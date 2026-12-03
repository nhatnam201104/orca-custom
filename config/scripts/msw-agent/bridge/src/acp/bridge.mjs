/**
 * ACP agent for MSW: session bookkeeping and the ACP method handlers.
 * Transport-agnostic: `createBridge()` returns handlers; acp-server.mjs wires
 * them to the SDK. Nothing here writes to stdout.
 */
import { randomUUID } from 'node:crypto'
import { isAbsolute, resolve } from 'node:path'
import { homedir } from 'node:os'
import { ensureEngine as defaultEnsureEngine } from '../engine-manager.mjs'
import { hasLoginToken as defaultHasLoginToken, mswStateDir } from '../msw-install.mjs'
import { ACCESS_MODES, createMswApi } from './msw-api.mjs'
import { EventStream } from './event-stream.mjs'
import { promptToMswContent } from './event-mapper.mjs'
import { runTurn } from './turn-runner.mjs'
import { createFileSessionStore } from '../session-store.mjs'
import { buildSessionTerminalEnv, defaultEnginePathDirs } from './session-env.mjs'

export { buildSessionTerminalEnv }

export const AUTH_METHOD_ID = 'msw-login'
export const MODEL_CONFIG_ID = 'model'
export const MODE_CONFIG_ID = 'mode'
export const EFFORT_CONFIG_ID = 'effort'
const DEFAULT_MODE = 'ask'
const SHUTDOWN_STOP_TIMEOUT_MS = 2_000
const FALLBACK_MODELS = Object.freeze([{ alias: 'balance', label: 'Balance' }])
const FALLBACK_EFFORTS = Object.freeze([
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' }
])
const PREFERRED_EFFORT = 'high'

export const MODES = Object.freeze([
  { id: 'ask', name: 'Ask', description: 'Ask before every action' },
  { id: 'auto', name: 'Auto', description: 'Ask only for actions MSW rates as risky' },
  { id: 'full', name: 'Full access', description: 'Never ask' }
])

/** Windows and macOS file systems ignore case; Linux does not. */
const isSamePath = (a, b, platform = process.platform) =>
  platform === 'linux' ? a === b : a.toLowerCase() === b.toLowerCase()

/** Errors the SDK turns into JSON-RPC errors with these codes. */
export class BridgeError extends Error {
  constructor(code, message, data) {
    super(message)
    this.code = code
    this.data = data
  }
}
export const authRequired = () =>
  new BridgeError(
    -32000,
    'Authentication required: sign in to MSW Agent first (run `msw-acp login`).'
  )
const invalidParams = (message) => new BridgeError(-32602, message)
const sessionNotFound = (id) => new BridgeError(-32002, `Session not found: ${id}`)

/** Efforts of the active model; none when MSW status is unavailable, so no option is offered blindly. */
function effortChoices(status, activeModel) {
  if (!status) {
    return []
  }
  if (
    status.model === activeModel?.alias &&
    Array.isArray(status.efforts) &&
    status.efforts.length
  ) {
    return status.efforts
  }
  if (Array.isArray(activeModel?.effortOptions) && activeModel.effortOptions.length) {
    return activeModel.effortOptions
  }
  return FALLBACK_EFFORTS
}

function modelOptions(status) {
  const models = (status?.models ?? []).filter((m) => m.enabled !== false && m.maintenance !== true)
  const list = models.length ? models : FALLBACK_MODELS
  const current = list.some((m) => m.alias === status?.model) ? status.model : list[0].alias
  const efforts = effortChoices(
    status,
    list.find((m) => m.alias === current)
  )
  const currentEffort = efforts.some((e) => e.value === status?.effort)
    ? status.effort
    : efforts.some((e) => e.value === PREFERRED_EFFORT)
      ? PREFERRED_EFFORT
      : efforts[0]?.value
  return { list, current, efforts, currentEffort }
}

function modelConfig({ list, current, efforts, currentEffort }) {
  return {
    configOptions: [
      {
        id: MODEL_CONFIG_ID,
        name: 'Model',
        category: 'model',
        type: 'select',
        currentValue: current,
        options: list.map((m) => ({
          value: m.alias,
          name: m.label ?? m.alias,
          ...(m.description ? { description: m.description } : {})
        }))
      },
      ...(efforts.length
        ? [
            {
              id: EFFORT_CONFIG_ID,
              name: 'Effort',
              category: 'thought_level',
              type: 'select',
              currentValue: currentEffort,
              options: efforts.map((e) => ({
                value: e.value,
                name: e.label ?? e.value,
                ...(e.description || e.warning ? { description: e.description ?? e.warning } : {})
              }))
            }
          ]
        : [])
    ],
    models: {
      currentModelId: current,
      availableModels: list.map((m) => ({ modelId: m.alias, name: m.label ?? m.alias }))
    }
  }
}

/** The permission mode as a config option (category "mode"), mirroring MODES 1:1. */
function modeConfigOption(modeId) {
  return {
    id: MODE_CONFIG_ID,
    name: 'Mode',
    category: 'mode',
    type: 'select',
    currentValue: modeId,
    options: MODES.map((m) => ({
      value: m.id,
      name: m.name,
      ...(m.description ? { description: m.description } : {})
    }))
  }
}

/** configOptions (model + effort + mode) plus the legacy `models` field, from cached model info. */
function configPayload(modeId, models) {
  const { configOptions, models: legacyModels } = modelConfig(models)
  return { configOptions: [...configOptions, modeConfigOption(modeId)], models: legacyModels }
}

export function createBridge({
  version,
  ensureEngine = defaultEnsureEngine,
  hasLoginToken = defaultHasLoginToken,
  apiFactory,
  streamFactory = (url, sessionApiKey) => new EventStream(url, { sessionApiKey }),
  sessionStore = createFileSessionStore(),
  log = (msg) => process.stderr.write(`[msw-acp] ${msg}\n`),
  env = process.env,
  enginePathDirs = defaultEnginePathDirs
} = {}) {
  const sessions = new Map()
  let api = null
  let lastModels = null // last known model catalogue/status, so mode replies need no extra status call
  let lastModelsLive = false
  const getApi = () => (api ??= apiFactory ? apiFactory() : createMswApi({ log }))

  function session(id) {
    const s = sessions.get(id)
    if (!s) {
      throw sessionNotFound(id)
    }
    return s
  }

  /** Persist what a new process needs to reopen this chat; a store failure must not break the chat. */
  function remember(s) {
    if (!s.conversationId) {
      return
    }
    try {
      sessionStore.put(s.id, { cwd: s.cwd, conversationId: s.conversationId, mode: s.mode })
    } catch (err) {
      log(`could not save session ${s.id}: ${err.message}`)
    }
  }

  function closeSession({ sessionId }) {
    const s = sessions.get(sessionId)
    s?.turn?.abort()
    s?.stream?.close()
    sessions.delete(sessionId)
    return {}
  }

  async function ensureConversation(s) {
    if (!s.conversationId) {
      // Record the id first: if the stream fails below, a retry reuses this conversation
      // instead of leaving another empty one in the MSW app.
      const terminalEnv = buildSessionTerminalEnv(env, { extraPathDirs: enginePathDirs() })
      s.conversationId = (
        await getApi().createConversation({
          workingDir: s.cwd,
          mode: s.mode,
          ...(terminalEnv ? { terminalEnv } : {})
        })
      ).id
      log(`session ${s.id} -> MSW conversation ${s.conversationId}`)
      remember(s)
    }
    if (s.stream) {
      return
    }
    const stream = streamFactory(
      getApi().eventsSocketUrl(s.conversationId),
      getApi().sessionApiKey()
    )
    await stream.open() // closes itself on failure
    if (!sessions.has(s.id)) {
      stream.close() // session closed while we were connecting
      throw sessionNotFound(s.id)
    }
    s.stream = stream
  }

  /** Adopt a POST /api/msw/config reply as the new catalogue; fall back to status() when it carries none. */
  async function adoptConfigReply(reply, applied) {
    const hasModels = Array.isArray(reply?.models) && reply.models.length > 0
    const status = hasModels ? { ...applied, ...reply } : await getApi().status()
    lastModels = modelOptions(status)
    lastModelsLive = Boolean(status)
    return lastModels
  }

  async function switchModel(s, value) {
    let known = lastModels ?? modelOptions(await getApi().status())
    if (!known.list.some((m) => m.alias === value)) {
      known = modelOptions(await getApi().status()) // the server may have just enabled it
      if (!known.list.some((m) => m.alias === value)) {
        throw invalidParams(`Unknown or unavailable MSW model: ${value}`)
      }
    }
    const updated = await getApi().setModel(value, s.conversationId ?? undefined)
    return configPayload(s.mode, await adoptConfigReply(updated, { model: value }))
  }

  async function switchEffort(s, value) {
    const known = lastModels ?? modelOptions(await getApi().status())
    if (!known.efforts.some((e) => e.value === value)) {
      throw invalidParams(`Unknown or unavailable MSW effort: ${value}`)
    }
    const updated = await getApi().setEffort(value, s.conversationId ?? undefined)
    return configPayload(
      s.mode,
      await adoptConfigReply(updated, { model: known.current, effort: value })
    )
  }

  /** The single mode-switching path: validate, apply to MSW when a conversation exists, then record it. */
  async function applyMode(s, modeId) {
    if (!ACCESS_MODES[modeId]) {
      throw invalidParams(`Unknown mode: ${modeId}`)
    }
    if (s.conversationId) {
      await getApi().applyAccessMode(s.conversationId, modeId)
    } // apply first: stay in sync on failure
    s.mode = modeId
    remember(s)
  }

  return {
    sessions,

    initialize() {
      const home = env.MSW_AGENT_HOME?.trim()
      if (home && !isSamePath(resolve(home), resolve(mswStateDir(homedir())))) {
        throw new BridgeError(
          -32603,
          `MSW_AGENT_HOME must be ${mswStateDir(homedir())} (MSW does not support another home yet).`
        )
      }
      return {
        protocolVersion: 1,
        agentInfo: { name: 'msw-agent', title: 'MSW Agent', version },
        agentCapabilities: {
          loadSession: true,
          promptCapabilities: { image: true, embeddedContext: true },
          sessionCapabilities: { delete: {}, close: {} } // the bridge implements session/delete and session/close
        },
        authMethods: [
          {
            id: AUTH_METHOD_ID,
            name: 'Sign in to MSW',
            description: 'Run `msw-acp login` to open MSW Agent and sign in.'
          }
        ]
      }
    },

    authenticate() {
      if (!hasLoginToken()) {
        throw authRequired()
      }
      return {}
    },

    async newSession({ cwd }) {
      if (typeof cwd !== 'string' || !isAbsolute(cwd)) {
        throw invalidParams(`cwd must be an absolute path: ${cwd}`)
      }
      if (!hasLoginToken()) {
        throw authRequired()
      }
      try {
        await ensureEngine({ onStatus: log })
      } catch (err) {
        throw new BridgeError(-32603, `Could not start the MSW engine: ${err.message}`)
      }
      const id = randomUUID()
      sessions.set(id, {
        id,
        cwd,
        mode: DEFAULT_MODE,
        conversationId: null,
        stream: null,
        turn: null,
        turnDone: null,
        alwaysAllowed: new Set()
      })
      if (lastModelsLive) {
        // Answer from the live cache and refresh behind it: status() can wait on MSW's catalogue refresh.
        void getApi()
          .status()
          .then((st) => {
            if (st) {
              lastModels = modelOptions(st)
            }
          })
          .catch(() => {})
      } else {
        const st = await getApi()
          .status()
          .catch(() => null)
        lastModels = modelOptions(st)
        lastModelsLive = Boolean(st)
      }
      return {
        sessionId: id,
        modes: { currentModeId: DEFAULT_MODE, availableModes: MODES },
        ...configPayload(DEFAULT_MODE, lastModels)
      }
    },

    /**
     * Reopen a chat from an earlier bridge process on its MSW conversation. MSW keeps the history and
     * Orca its own transcript, so nothing is replayed. The event stream opens now so MSW's resend of
     * past events is drained before the next prompt subscribes.
     */
    async loadSession({ sessionId, cwd }) {
      let s = sessions.get(sessionId)
      if (!s) {
        const record = sessionStore.get(sessionId)
        if (!record) {
          throw sessionNotFound(sessionId)
        }
        if (!hasLoginToken()) {
          throw authRequired()
        }
        try {
          await ensureEngine({ onStatus: log })
        } catch (err) {
          throw new BridgeError(-32603, `Could not start the MSW engine: ${err.message}`)
        }
        s = {
          id: sessionId,
          cwd: typeof cwd === 'string' && isAbsolute(cwd) ? cwd : record.cwd,
          mode: ACCESS_MODES[record.mode] ? record.mode : DEFAULT_MODE,
          conversationId: record.conversationId,
          stream: null,
          turn: null,
          turnDone: null,
          alwaysAllowed: new Set()
        }
        sessions.set(sessionId, s)
        try {
          await ensureConversation(s)
        } catch (err) {
          sessions.delete(sessionId)
          throw new BridgeError(
            -32002,
            `Could not reopen MSW conversation ${record.conversationId}: ${err.message}`
          )
        }
      }
      lastModels = modelOptions(
        await getApi()
          .status()
          .catch(() => null)
      )
      return {
        modes: { currentModeId: s.mode, availableModes: MODES },
        ...configPayload(s.mode, lastModels)
      }
    },

    async prompt({ sessionId, prompt }, client) {
      const s = session(sessionId)
      if (s.turn) {
        throw invalidParams('A prompt is already running in this session.')
      }
      const content = promptToMswContent(prompt)
      if (!content.length) {
        throw invalidParams('The prompt is empty.')
      }
      const controller = new AbortController()
      s.turn = controller
      try {
        await ensureConversation(s)
        await getApi().applyAccessMode(s.conversationId, s.mode) // MSW's pin loop may have reset it on disk
        const turnDone = runTurn({
          api: getApi(),
          conversationId: s.conversationId,
          stream: s.stream,
          content,
          alwaysAllowed: s.alwaysAllowed,
          signal: controller.signal,
          log,
          sendUpdate: (update) => client.notify('session/update', { sessionId, update }),
          requestPermission: (toolCall, options) =>
            client.request('session/request_permission', { sessionId, toolCall, options })
        })
        s.turnDone = turnDone // shutdown() waits on this instead of firing its own racing interrupt
        return await turnDone
      } finally {
        s.turn = null
        s.turnDone = null
      }
    },

    cancel({ sessionId }) {
      sessions.get(sessionId)?.turn?.abort()
    },

    async setMode({ sessionId, modeId }) {
      await applyMode(session(sessionId), modeId)
      return {}
    },

    async setConfigOption({ sessionId, configId, value }) {
      const s = session(sessionId)
      if (configId === MODE_CONFIG_ID) {
        await applyMode(s, value) // same path as session/set_mode: one source of truth for modes
        return {
          configOptions: configPayload(s.mode, lastModels ?? modelOptions(null)).configOptions
        }
      }
      if (configId === EFFORT_CONFIG_ID) {
        const { configOptions } = await switchEffort(s, value)
        return { configOptions }
      }
      if (configId !== MODEL_CONFIG_ID) {
        throw invalidParams(`Unknown config option: ${configId}`)
      }
      const { configOptions } = await switchModel(s, value)
      return { configOptions }
    },

    async setModel({ sessionId, modelId }) {
      await switchModel(session(sessionId), modelId)
      return {}
    },

    closeSession,

    /** Forget the chat for good: unlike close, it can no longer be reopened. The MSW conversation stays. */
    deleteSession({ sessionId }) {
      const result = closeSession({ sessionId })
      try {
        sessionStore.remove(sessionId)
      } catch (err) {
        log(`could not forget session ${sessionId}: ${err.message}`)
      }
      return result
    },

    /**
     * Abort every running turn and wait (bounded) for its cancel cleanup, then
     * drop all sessions. The cleanup — reject a pending MSW confirmation
     * (never accept) followed by an interrupt, or just an interrupt mid-run —
     * happens inside the turn itself, so shutdown must not fire a second
     * interrupt that races it. Waiting on the turn promise also guarantees the
     * rejection has reached MSW before the process exits (msw-acp.mjs exits
     * right after this resolves); without it, the conversation would stay in
     * waiting_for_confirmation and MSW would run the pending tool on the next
     * message there.
     */
    async shutdown() {
      const stopping = [...sessions.values()].filter((s) => s.turn)
      for (const s of stopping) {
        s.turn.abort()
      }
      await Promise.race([
        Promise.allSettled(stopping.map((s) => s.turnDone ?? Promise.resolve())),
        new Promise((r) => setTimeout(r, SHUTDOWN_STOP_TIMEOUT_MS))
      ])
      for (const s of sessions.values()) {
        s.stream?.close()
      }
      sessions.clear()
    }
  }
}
