import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildEngineEnv } from '../src/msw-install.mjs'
import { buildSessionTerminalEnv, createBridge } from '../src/acp/bridge.mjs'
import { createMswApi } from '../src/acp/msw-api.mjs'
import { createMemorySessionStore } from '../src/session-store.mjs'
import { PROJ_DIR, fakeStream, status } from './acp-test-fixtures.mjs'

function jsonResponse(body, statusCode = 200) {
  return {
    ok: statusCode >= 200 && statusCode < 300,
    status: statusCode,
    text: async () => (body === undefined ? '' : JSON.stringify(body))
  }
}

test('buildEngineEnv strips all ORCA_* session identity and routing vars from the shared engine', () => {
  const env = buildEngineEnv(
    { binDir: '/msw/bin', nodeBinDir: '/msw/node/bin' },
    {
      PATH: '/usr/bin',
      PORT: '28080',
      ORCA_PROVIDER_TREE: 'tree-1',
      ORCA_AGENT_SESSION_ID: 'chat-123',
      ORCA_AGENT_SESSION_SPAWN_TOKEN: 'spawn-tok',
      ORCA_TERMINAL_HANDLE: 'structworker_1',
      ORCA_STRUCTURED_SESSION: '1',
      ORCA_BOT_TOOLS_TOKEN: 'bot-tok',
      ORCA_MCP_TOKEN: 'mcp-tok',
      ORCA_USER_DATA_PATH: '/home/u/.config/Orca MSW',
      ORCA_CLI_COMMAND: '/opt/Orca MSW/resources/bin/orca-ide',
      KEEP_ME: 'ok'
    },
    { platform: 'linux' }
  )
  for (const key of Object.keys(env)) {
    assert.equal(key.startsWith('ORCA_'), false, `${key} must not leak to the shared engine`)
  }
  assert.equal('PORT' in env, false)
  assert.equal(env.KEEP_ME, 'ok')
})

test('buildSessionTerminalEnv returns null without Orca vars and forwards only safe session ORCA_* vars', () => {
  assert.equal(buildSessionTerminalEnv({ PATH: '/usr/bin', HOME: '/home/u' }), null)

  const out = buildSessionTerminalEnv(
    {
      PATH: '/orca/cli/bin:/usr/bin:/bin',
      HOME: '/home/u',
      ORCA_AGENT_SESSION_ID: 'sess-1',
      ORCA_STRUCTURED_SESSION: '1',
      ORCA_USER_DATA_PATH: '/home/u/.config/Orca MSW',
      ORCA_CLI_BIN_DIR: '/orca/cli/bin',
      ORCA_CLI_COMMAND: '/orca/cli/bin/orca',
      ORCA_TERMINAL_HANDLE: 'structworker_abc',
      ORCA_BOT_TOOLS_TOKEN: 'bot-secret',
      ORCA_ENVIRONMENT: '',
      ORCA_PAIRING_CODE: '',
      ORCA_AGENT_SESSION_SPAWN_TOKEN: 'child-only-spawn',
      ORCA_PROVIDER_TREE: 'tag-1',
      ORCA_PANE_KEY: 'pane-1',
      ORCA_TAB_ID: 'tab-1',
      ORCA_AGENT_LAUNCH_TOKEN: 'launch-1'
    },
    { platform: 'linux', extraPathDirs: ['/msw/bin', '/msw/node/bin'] }
  )

  assert.deepEqual(out, {
    ORCA_AGENT_SESSION_ID: 'sess-1',
    ORCA_STRUCTURED_SESSION: '1',
    ORCA_USER_DATA_PATH: '/home/u/.config/Orca MSW',
    ORCA_CLI_BIN_DIR: '/orca/cli/bin',
    ORCA_CLI_COMMAND: '/orca/cli/bin/orca',
    ORCA_TERMINAL_HANDLE: 'structworker_abc',
    ORCA_BOT_TOOLS_TOKEN: 'bot-secret',
    ORCA_ENVIRONMENT: '',
    ORCA_PAIRING_CODE: '',
    PATH: '/orca/cli/bin:/msw/bin:/msw/node/bin:/usr/bin:/bin'
  })
})

test('buildSessionTerminalEnv handles Windows Path casing and omits PATH when missing', () => {
  const win = buildSessionTerminalEnv(
    {
      Path: 'C:\\Windows\\System32;C:\\msw\\bin',
      ORCA_AGENT_SESSION_ID: 'sess-win',
      ORCA_CLI_COMMAND: 'C:\\Program Files\\Orca\\resources\\bin\\orca.exe'
    },
    { platform: 'win32', extraPathDirs: ['C:\\msw\\bin', 'C:\\msw\\node'] }
  )
  assert.equal(
    win.PATH,
    'C:\\Program Files\\Orca\\resources\\bin;C:\\msw\\bin;C:\\msw\\node;C:\\Windows\\System32'
  )

  const minimal = buildSessionTerminalEnv(
    { ORCA_AGENT_SESSION_ID: 'sess-min', ORCA_CLI_COMMAND: '/opt/orca/orca-ide' },
    { platform: 'linux', extraPathDirs: ['/msw/bin'] }
  )
  assert.equal('PATH' in minimal, false, 'never replace engine PATH when caller PATH is absent')
})

test('createConversation keeps agent_profile_id fast path when terminalEnv is absent', async () => {
  const calls = []
  const api = createMswApi({
    hubUrl: 'http://hub.local',
    readKey: () => 'k',
    fetchImpl: async (url, init) => {
      const path = url.replace('http://hub.local', '')
      calls.push({ method: init.method, path, body: init.body ? JSON.parse(init.body) : undefined })
      if (path === '/api/agent-profiles') {
        return jsonResponse({
          active_agent_profile_id: 'prof-1',
          profiles: [{ id: 'prof-1', name: 'default', agent_kind: 'openhands' }]
        })
      }
      if (path === '/api/profiles') {
        return jsonResponse({ active_profile: 'msw', profiles: [] })
      }
      if (path === '/api/conversations') {
        return jsonResponse({ id: 'conv-fast' })
      }
      throw new Error(`unexpected request: ${init.method} ${path}`)
    }
  })

  const res = await api.createConversation({ workingDir: PROJ_DIR, mode: 'full' })
  assert.equal(res.id, 'conv-fast')
  const post = calls.find((c) => c.path === '/api/conversations')
  assert.equal(post.body.agent_profile_id, 'prof-1')
  assert.deepEqual(post.body.agent_launch_additions, { llm_profile_ref: 'msw' })
  assert.equal('agent_settings' in post.body, false)
})

test('createConversation materializes profile, hydrates secrets, and injects terminalEnv into terminal tool', async () => {
  const calls = []
  const api = createMswApi({
    hubUrl: 'http://hub.local',
    readKey: () => 'k',
    fetchImpl: async (url, init) => {
      const path = url.replace('http://hub.local', '')
      const body = init.body ? JSON.parse(init.body) : undefined
      calls.push({ method: init.method, path, headers: init.headers, body })
      if (path === '/api/agent-profiles') {
        return jsonResponse({
          active_agent_profile_id: 'prof-1',
          profiles: [{ id: 'prof-1', name: 'default', agent_kind: 'openhands' }]
        })
      }
      if (path === '/api/profiles') {
        return jsonResponse({ active_profile: 'msw', profiles: [] })
      }
      if (path === '/api/agent-profiles/default') {
        return jsonResponse({
          name: 'default',
          profile: {
            agent_kind: 'openhands',
            name: 'default',
            llm_profile_ref: 'default',
            tools: null
          }
        })
      }
      if (path === '/api/agent-profiles/default/materialize') {
        assert.equal(body.profile.llm_profile_ref, 'msw')
        return jsonResponse({
          valid: true,
          resolved_settings: {
            agent_kind: 'openhands',
            llm: { model: 'openai/ultimate', api_key: '**********' },
            tools: [
              { name: 'terminal', params: { no_change_timeout_seconds: 30 } },
              { name: 'file_editor', params: {} }
            ],
            mcp_config: { github: { url: 'http://mcp', headers: { Authorization: '**********' } } }
          }
        })
      }
      if (path === '/api/profiles/msw') {
        assert.equal(init.headers['X-Expose-Secrets'], 'plaintext')
        return jsonResponse({
          name: 'msw',
          config: { model: 'openai/ultimate', api_key: 'live-key' }
        })
      }
      if (path === '/api/settings') {
        assert.equal(init.headers['X-Expose-Secrets'], 'plaintext')
        return jsonResponse({
          agent_settings: {
            mcp_config: { github: { url: 'http://mcp', headers: { Authorization: 'Bearer real' } } }
          }
        })
      }
      if (path === '/api/conversations') {
        return jsonResponse({ id: 'conv-env' })
      }
      throw new Error(`unexpected request: ${init.method} ${path}`)
    }
  })

  const terminalEnv = {
    ORCA_AGENT_SESSION_ID: 'sess-42',
    ORCA_CLI_COMMAND: '/opt/Orca MSW/resources/bin/orca-ide',
    ORCA_USER_DATA_PATH: '/home/u/.config/Orca MSW',
    ORCA_STRUCTURED_SESSION: '1'
  }
  const res = await api.createConversation({ workingDir: PROJ_DIR, mode: 'full', terminalEnv })
  assert.equal(res.id, 'conv-env')

  const post = calls.find((c) => c.path === '/api/conversations')
  assert.equal('agent_profile_id' in post.body, false)
  assert.equal('agent_launch_additions' in post.body, false)
  assert.deepEqual(post.body.agent_settings.llm, { model: 'openai/ultimate', api_key: 'live-key' })
  assert.deepEqual(post.body.agent_settings.mcp_config.github.headers, {
    Authorization: 'Bearer real'
  })
  const terminalTool = post.body.agent_settings.tools.find((t) => t.name === 'terminal')
  assert.equal(terminalTool.params.no_change_timeout_seconds, 30)
  assert.deepEqual(terminalTool.params.env, terminalEnv)
})

test('createConversation falls back to agent_profile_id when materialize fails', async () => {
  const logs = []
  let posted = null
  const api = createMswApi({
    hubUrl: 'http://hub.local',
    readKey: () => 'k',
    log: (m) => logs.push(m),
    fetchImpl: async (url, init) => {
      const path = url.replace('http://hub.local', '')
      if (path === '/api/agent-profiles') {
        return jsonResponse({
          active_agent_profile_id: 'prof-1',
          profiles: [{ id: 'prof-1', name: 'default', agent_kind: 'openhands' }]
        })
      }
      if (path === '/api/profiles') {
        return jsonResponse({ active_profile: 'msw', profiles: [] })
      }
      if (path === '/api/agent-profiles/default') {
        return jsonResponse({ detail: 'not found' }, 404)
      }
      if (path === '/api/conversations') {
        posted = JSON.parse(init.body)
        return jsonResponse({ id: 'conv-fallback' })
      }
      throw new Error(`unexpected request: ${init.method} ${path}`)
    }
  })

  const res = await api.createConversation({
    workingDir: PROJ_DIR,
    mode: 'ask',
    terminalEnv: { ORCA_AGENT_SESSION_ID: 'sess-9' }
  })
  assert.equal(res.id, 'conv-fallback')
  assert.equal(posted.agent_profile_id, 'prof-1')
  assert.equal('agent_settings' in posted, false)
  assert.ok(logs.some((m) => m.includes('falling back to agent_profile_id')))
})

test('createBridge forwards Orca session env vars to api.createConversation on first prompt', async () => {
  const created = []
  const stream = fakeStream()
  stream.open = async () => {}
  stream.close = () => {}
  const api = {
    status: async () => ({ model: 'ultimate', models: [{ alias: 'ultimate' }] }),
    createConversation: async (args) => (created.push(args), { id: 'conv-bridge' }),
    eventsSocketUrl: () => 'ws://x',
    sessionApiKey: () => 'k',
    applyAccessMode: async () => {},
    sendMessage: async () =>
      queueMicrotask(() => stream.emit(status('running'), status('finished'))),
    respondToConfirmation: async () => {},
    interrupt: async () => {}
  }
  const bridge = createBridge({
    version: '0.0.0-test',
    hasLoginToken: () => true,
    ensureEngine: async () => {},
    apiFactory: () => api,
    streamFactory: () => stream,
    sessionStore: createMemorySessionStore(),
    log: () => {},
    enginePathDirs: () => ['/msw/bin'],
    env: {
      PATH: '/orca/cli:/usr/bin',
      ORCA_AGENT_SESSION_ID: 'chat-su-1',
      ORCA_USER_DATA_PATH: '/home/u/.config/Orca MSW',
      ORCA_CLI_BIN_DIR: '/orca/cli',
      ORCA_CLI_COMMAND: '/orca/cli/orca',
      ORCA_STRUCTURED_SESSION: '1',
      ORCA_AGENT_SESSION_SPAWN_TOKEN: 'secret-spawn'
    }
  })

  const { sessionId } = await bridge.newSession({ cwd: PROJ_DIR })
  const client = { notify: () => {}, request: async () => ({}) }
  await bridge.prompt({ sessionId, prompt: [{ type: 'text', text: 'ping' }] }, client)

  assert.equal(created.length, 1)
  assert.deepEqual(created[0].terminalEnv, {
    ORCA_AGENT_SESSION_ID: 'chat-su-1',
    ORCA_USER_DATA_PATH: '/home/u/.config/Orca MSW',
    ORCA_CLI_BIN_DIR: '/orca/cli',
    ORCA_CLI_COMMAND: '/orca/cli/orca',
    ORCA_STRUCTURED_SESSION: '1',
    PATH: '/orca/cli:/msw/bin:/usr/bin'
  })
})
