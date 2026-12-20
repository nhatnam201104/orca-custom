/**
 * Thin REST client for the MSW engine hub (agent-server API + MSW gateway
 * routes). Every call carries the local session key; no call logs it.
 */
import { HUB_URL, authHeaders, readSessionApiKey } from '../engine-client.mjs'

const REQUEST_TIMEOUT_MS = 30_000

export class MswApiError extends Error {
  constructor(method, path, status, detail) {
    super(`MSW ${method} ${path} failed (${status}): ${detail}`)
    this.name = 'MswApiError'
    this.status = status
    this.detail = detail
  }
}

/** Confirmation policy + security analyzer for each ACP mode id (mirrors MSW's own access modes). */
export const ACCESS_MODES = Object.freeze({
  ask: Object.freeze({ policy: { kind: 'AlwaysConfirm' }, securityAnalyzer: null }),
  auto: Object.freeze({
    policy: { kind: 'ConfirmRisky', threshold: 'HIGH', confirm_unknown: true },
    securityAnalyzer: { kind: 'LLMSecurityAnalyzer' }
  }),
  full: Object.freeze({ policy: { kind: 'NeverConfirm' }, securityAnalyzer: null })
})

/**
 * @param {object} [o]
 * @param {() => string|null} [o.readKey]  read per call, so a rotated key is picked up without a restart
 */
export function createMswApi({
  hubUrl = HUB_URL,
  readKey = () => readSessionApiKey(),
  fetchImpl = fetch,
  log = () => {}
} = {}) {
  async function call(method, path, body, extraHeaders) {
    const res = await fetchImpl(`${hubUrl}${path}`, {
      method,
      headers: { ...authHeaders(readKey()), 'Content-Type': 'application/json', ...extraHeaders },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    })
    const text = await res.text()
    if (!res.ok) {
      let detail = text.slice(0, 300)
      try {
        const parsed = JSON.parse(text)
        detail = parsed?.detail?.message ?? parsed?.detail ?? parsed?.error ?? detail
        if (typeof detail !== 'string') {
          detail = JSON.stringify(detail).slice(0, 300)
        }
      } catch {}
      throw new MswApiError(method, path, res.status, detail)
    }
    return text ? JSON.parse(text) : null
  }

  const setConfig = (patch, conversationId) =>
    call('POST', '/api/msw/config', { ...patch, ...(conversationId ? { conversationId } : {}) })
  const conv = (id) => `/api/conversations/${encodeURIComponent(id)}`
  const PLAINTEXT_SECRETS = Object.freeze({ 'X-Expose-Secrets': 'plaintext' })

  /**
   * Resolve the active OpenHands profile into concrete `agent_settings` so per-session
   * terminal environment variables (Orca session identity & CLI routing) can be attached
   * to the conversation's `terminal` tool without mutating the shared MSW engine.
   * Returns null when the active profile cannot be materialized (caller falls back to profile id).
   */
  async function resolveAgentSettingsWithTerminalEnv({ agentProfiles, llmProfiles, terminalEnv }) {
    const active = agentProfiles.profiles?.find(
      (p) => p.id === agentProfiles.active_agent_profile_id
    )
    if (!active?.name || (active.agent_kind && active.agent_kind !== 'openhands')) {
      return null
    }
    const detail = await call('GET', `/api/agent-profiles/${encodeURIComponent(active.name)}`)
    const profile = detail?.profile
    if (!profile || (profile.agent_kind && profile.agent_kind !== 'openhands')) {
      return null
    }
    const activeLlmProfile = llmProfiles?.active_profile || profile.llm_profile_ref || null
    const draft = activeLlmProfile ? { ...profile, llm_profile_ref: activeLlmProfile } : profile
    const materialized = await call(
      'POST',
      `/api/agent-profiles/${encodeURIComponent(active.name)}/materialize`,
      { profile: draft }
    )
    if (!materialized?.valid || materialized?.resolved_settings?.agent_kind !== 'openhands') {
      return null
    }
    const settings = structuredClone(materialized.resolved_settings)

    // `/materialize` redacts secret fields; hydrate live LLM / MCP / critic secrets from the local server.
    let rawSettingsPromise = null
    const getRawSettings = () =>
      (rawSettingsPromise ??= call('GET', '/api/settings', undefined, PLAINTEXT_SECRETS))

    if (activeLlmProfile) {
      const llmDetail = await call(
        'GET',
        `/api/profiles/${encodeURIComponent(activeLlmProfile)}`,
        undefined,
        PLAINTEXT_SECRETS
      )
      if (llmDetail?.config) {
        settings.llm = llmDetail.config
      }
    } else {
      const raw = await getRawSettings()
      if (raw?.agent_settings?.llm) {
        settings.llm = raw.agent_settings.llm
      }
    }

    const mcpKeys = Object.keys(settings.mcp_config ?? {})
    const needsCriticKey = Boolean(
      settings.verification?.critic_enabled && settings.verification?.critic_api_key
    )
    if (mcpKeys.length > 0 || needsCriticKey) {
      const raw = await getRawSettings()
      const rawMcp = raw?.agent_settings?.mcp_config ?? {}
      for (const key of mcpKeys) {
        if (rawMcp[key]) {
          settings.mcp_config[key] = rawMcp[key]
        }
      }
      if (needsCriticKey && raw?.agent_settings?.verification?.critic_api_key) {
        settings.verification.critic_api_key = raw.agent_settings.verification.critic_api_key
      }
    }

    const metaLlmNames = Object.keys(settings.meta_profile_llms ?? {})
    if (metaLlmNames.length > 0) {
      const loaded = await Promise.all(
        metaLlmNames.map(async (name) => [
          name,
          await call(
            'GET',
            `/api/profiles/${encodeURIComponent(name)}`,
            undefined,
            PLAINTEXT_SECRETS
          )
        ])
      )
      for (const [name, item] of loaded) {
        if (item?.config) {
          settings.meta_profile_llms[name] = item.config
        }
      }
    }

    const tools = Array.isArray(settings.tools)
      ? settings.tools.map((tool) => ({ ...tool, params: { ...tool.params } }))
      : [{ name: 'terminal', params: {} }]
    const terminalTool = tools.find((t) => t.name === 'terminal' || t.name === 'TerminalTool')
    if (terminalTool) {
      terminalTool.params = {
        ...terminalTool.params,
        env: { ...terminalTool.params?.env, ...terminalEnv }
      }
    } else {
      tools.push({ name: 'terminal', params: { env: { ...terminalEnv } } })
    }
    settings.tools = tools
    return settings
  }

  return Object.freeze({
    /** Session key for the event socket's first-message auth (a function, so it never serializes). */
    sessionApiKey: () => readKey(),

    /** Create a conversation the way the MSW app does, minus its browser-only client tools and git worktree. */
    async createConversation({ workingDir, mode, terminalEnv }) {
      const [agentProfiles, llmProfiles] = await Promise.all([
        call('GET', '/api/agent-profiles'),
        call('GET', '/api/profiles')
      ])
      if (!agentProfiles?.active_agent_profile_id) {
        throw new Error(
          'MSW has no active agent profile. Open the MSW Agent app once to set one up.'
        )
      }
      const access = ACCESS_MODES[mode] ?? ACCESS_MODES.ask
      let agentSettings = null
      if (terminalEnv && Object.keys(terminalEnv).length > 0) {
        try {
          agentSettings = await resolveAgentSettingsWithTerminalEnv({
            agentProfiles,
            llmProfiles,
            terminalEnv
          })
        } catch (err) {
          log(
            `could not attach session terminal env; falling back to agent_profile_id: ${err.message}`
          )
        }
      }
      const agentSource = agentSettings
        ? { agent_settings: agentSettings }
        : {
            agent_profile_id: agentProfiles.active_agent_profile_id,
            ...(llmProfiles?.active_profile
              ? { agent_launch_additions: { llm_profile_ref: llmProfiles.active_profile } }
              : {})
          }
      return call('POST', '/api/conversations', {
        ...agentSource,
        workspace: { working_dir: workingDir },
        confirmation_policy: access.policy,
        ...(access.securityAnalyzer ? { security_analyzer: access.securityAnalyzer } : {}),
        worktree: false, // Orca owns worktrees
        stuck_detection: true,
        autotitle: true,
        tags: { client: 'orca' }
      })
    },

    sendMessage: (id, content) =>
      call('POST', `${conv(id)}/events`, { role: 'user', content, run: true }),
    respondToConfirmation: (id, accept, reason) =>
      call('POST', `${conv(id)}/events/respond_to_confirmation`, {
        accept,
        ...(reason ? { reason } : {})
      }),
    interrupt: (id) => call('POST', `${conv(id)}/interrupt`),

    async applyAccessMode(id, mode) {
      const access = ACCESS_MODES[mode] ?? ACCESS_MODES.ask
      await call('POST', `${conv(id)}/confirmation_policy`, { policy: access.policy })
      await call('POST', `${conv(id)}/security_analyzer`, {
        security_analyzer: access.securityAnalyzer
      })
    },

    /** MSW gateway status: current model and the model catalogue. */
    status: () => call('GET', '/api/msw/status'),
    /** Patch the (global) MSW model/effort; with a conversation id, also move that conversation onto it. */
    setConfig,
    setModel: (model, conversationId) => setConfig({ model }, conversationId),
    setEffort: (effort, conversationId) => setConfig({ effort }, conversationId),

    /** Event socket URL. Carries no credentials: the key goes in the first message (see EventStream). */
    eventsSocketUrl: (id) =>
      `${hubUrl.replace(/^http/, 'ws')}/sockets/events/${encodeURIComponent(id)}?resend_mode=all`
  })
}
