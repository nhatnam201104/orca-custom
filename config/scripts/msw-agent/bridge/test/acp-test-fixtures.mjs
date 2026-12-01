import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { runTurn } from '../src/acp/turn-runner.mjs'
import { createBridge } from '../src/acp/bridge.mjs'
import { createMemorySessionStore } from '../src/session-store.mjs'

// An absolute working directory on any host (the bridge rejects relative cwd values).
export const PROJ_DIR = resolve(tmpdir(), 'proj')

// ── fixtures (shapes captured from a real MSW 2.0.63 conversation) ───────────

export const delta = (content) => ({
  id: `d-${Math.random()}`,
  kind: 'StreamingDeltaEvent',
  source: 'agent',
  content
})
export const status = (value) => ({
  id: `s-${Math.random()}`,
  kind: 'ConversationStateUpdateEvent',
  key: 'execution_status',
  value
})
export const assistant = (text) => ({
  id: `m-${Math.random()}`,
  kind: 'MessageEvent',
  source: 'agent',
  llm_message: { role: 'assistant', content: [{ type: 'text', text }] }
})
export const action = (id, tool_name, act, extra = {}) => ({
  id: `a-${id}`,
  kind: 'ActionEvent',
  source: 'agent',
  tool_name,
  tool_call_id: id,
  action: act,
  thought: [],
  ...extra
})
export const observation = (id, text, is_error = false) => ({
  id: `o-${id}`,
  kind: 'ObservationEvent',
  tool_call_id: id,
  observation: { content: [{ type: 'text', text }], is_error }
})

export function fakeStream() {
  const listeners = new Set()
  const fatals = new Set()
  return {
    subscribe: (fn, onFatal) => {
      listeners.add(fn)
      if (onFatal) {
        fatals.add(onFatal)
      }
      return () => {
        listeners.delete(fn)
        fatals.delete(onFatal)
      }
    },
    emit: (...events) => events.forEach((e) => listeners.forEach((fn) => fn(e))),
    die: (err) => fatals.forEach((fn) => fn(err))
  }
}

export function harness({ answers = [], onSend, permission } = {}) {
  const stream = fakeStream()
  const calls = { confirmations: [], interrupts: 0, updates: [], permissionAsks: 0 }
  const api = {
    sendMessage: async () => onSend?.(stream),
    respondToConfirmation: async (_id, accept, reason) =>
      calls.confirmations.push({ accept, reason }),
    interrupt: async () => {
      calls.interrupts += 1
      stream.emit(status('paused'))
    }
  }
  const requestPermission = async (toolCall) => {
    calls.permissionAsks += 1
    calls.lastAsked = toolCall
    if (permission) {
      return permission(toolCall)
    }
    return { outcome: { outcome: 'selected', optionId: answers.shift() ?? 'allow_once' } }
  }
  const sendUpdate = async (u) => calls.updates.push(u)
  return { stream, api, calls, requestPermission, sendUpdate }
}

export const turn = (h, extra = {}) =>
  runTurn({
    api: h.api,
    conversationId: 'c',
    stream: h.stream,
    content: [],
    sendUpdate: h.sendUpdate,
    requestPermission: h.requestPermission,
    alwaysAllowed: new Set(),
    ...extra
  })

export const tick = () => new Promise((r) => setTimeout(r, 10))

export function bridgeWith({
  loggedIn = true,
  engineError,
  streamFactory,
  apiExtra = {},
  sessionStore = createMemorySessionStore()
} = {}) {
  const created = []
  const api = {
    status: async () => ({
      model: 'performance',
      models: [
        { alias: 'balance' },
        { alias: 'performance' },
        { alias: 'ultimate', maintenance: true }
      ]
    }),
    createConversation: async (args) => (created.push(args), { id: 'conv-1' }),
    eventsSocketUrl: () => 'ws://x',
    sessionApiKey: () => 'k',
    applyAccessMode: async () => {},
    sendMessage: async () => {},
    respondToConfirmation: async () => {},
    interrupt: async () => {},
    ...apiExtra
  }
  const bridge = createBridge({
    version: '0.0.0-test',
    hasLoginToken: () => loggedIn,
    ensureEngine: async () => {
      if (engineError) {
        throw new Error(engineError)
      }
    },
    apiFactory: () => api,
    ...(streamFactory ? { streamFactory } : {}),
    sessionStore,
    log: () => {},
    env: {}
  })
  return { bridge, created }
}
