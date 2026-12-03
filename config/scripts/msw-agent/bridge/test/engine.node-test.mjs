import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  mkdtempSync,
  writeFileSync,
  mkdirSync,
  existsSync,
  readFileSync,
  utimesSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'

// Isolate every state file (~/.msw-agent-v2/...) from the real user profile.
const fakeHome = mkdtempSync(join(tmpdir(), 'msw-orca-test-'))
process.env.USERPROFILE = fakeHome
process.env.HOME = fakeHome

const { buildEngineEnv, candidateResourceDirs, resolveMswInstall } =
  await import('../src/msw-install.mjs')
const { EngineState, READINESS_PATH, classifyReadinessStatus, classifyRequestError, probeEngine } =
  await import('../src/engine-client.mjs')
const { isMswHubCommand, parseNetstatListeners } = await import('../src/process-utils.mjs')
const { acquireStartLock, clearOwnRuntimeRecord, paths, releaseStartLockHeldBy, writeJsonAtomic } =
  await import('../src/state-files.mjs')
const { ensureEngine } = await import('../src/engine-manager.mjs')

const RES = join('C:', 'Users', 'u', 'AppData', 'Local', 'Programs', 'MSW Agent', 'resources')
const WIN_ENV = { LOCALAPPDATA: join('C:', 'Users', 'u', 'AppData', 'Local') }

// ── install discovery ────────────────────────────────────────────────────────

test('candidateResourceDirs puts the MSW_AGENT_RESOURCES override first on Windows', () => {
  assert.deepEqual(
    candidateResourceDirs({
      env: { ...WIN_ENV, MSW_AGENT_RESOURCES: 'X:\\msw' },
      platform: 'win32'
    }),
    ['X:\\msw', RES]
  )
})

test('resolveMswInstall throws a clear error when nothing is installed', () => {
  assert.throws(
    () =>
      resolveMswInstall({
        env: {},
        platform: 'win32',
        home: join('C:', 'Users', 'u'),
        exists: () => false
      }),
    /MSW Agent is not installed/
  )
})

test('resolveMswInstall rejects an install missing the engine launcher', () => {
  const exists = (p) => !p.endsWith('dev-with-automation.mjs')
  assert.throws(
    () => resolveMswInstall({ env: WIN_ENV, platform: 'win32', exists }),
    /incomplete or incompatible/
  )
})

test('resolveMswInstall prefers arch-tagged runtime dirs', () => {
  const install = resolveMswInstall({
    env: WIN_ENV,
    platform: 'win32',
    arch: 'x64',
    exists: () => true
  })
  assert.equal(install.nodeExe, join(RES, 'node-x64', 'node.exe'))
  assert.equal(install.pythonRuntimeDir, join(RES, 'python-runtime'))
})

test('buildEngineEnv prepends bundled runtimes once, drops PORT, and does not mutate its input', () => {
  const base = Object.freeze({ Path: 'C:\\Windows', PORT: '8000' })
  const install = { binDir: 'B', nodeDir: 'N', pythonRuntimeDir: 'PY' }
  const env = buildEngineEnv(install, base)
  assert.equal(env.Path, ['B', 'N', 'C:\\Windows'].join(delimiter))
  assert.equal(buildEngineEnv(install, env).Path, env.Path, 'applying twice must not grow PATH')
  assert.equal(env.PORT, undefined)
  assert.equal(env.MSW_STACK_DETACHED, '1')
  assert.equal(base.PORT, '8000')
})

// ── readiness probe ──────────────────────────────────────────────────────────

test('classifyReadinessStatus maps authenticated API responses to engine states', () => {
  assert.equal(classifyReadinessStatus(200), EngineState.HEALTHY)
  assert.equal(classifyReadinessStatus(401), EngineState.AUTH_FAILED)
  assert.equal(classifyReadinessStatus(502), EngineState.STARTING)
  assert.equal(classifyReadinessStatus(500), EngineState.STARTING)
  assert.equal(classifyReadinessStatus(404), EngineState.UNHEALTHY)
})

test('classifyRequestError treats held or reset requests as starting and refused as down', () => {
  const timeout = Object.assign(new Error('t'), { name: 'TimeoutError' })
  const socket = Object.assign(new Error('s'), { cause: { code: 'UND_ERR_SOCKET' } })
  const refused = Object.assign(new Error('r'), { cause: { code: 'ECONNREFUSED' } })
  assert.equal(classifyRequestError(timeout), EngineState.STARTING)
  assert.equal(classifyRequestError(socket), EngineState.STARTING)
  assert.equal(classifyRequestError(refused), EngineState.DOWN)
  assert.equal(classifyRequestError(new Error('other')), EngineState.UNHEALTHY)
})

test("probeEngine probes an authenticated API route, not the hub's bootstrap /server_info stub", async () => {
  const seen = []
  const fetchImpl = async (url, init) => {
    seen.push({ url, key: init.headers['X-Session-API-Key'] })
    return new Response('7', { status: 200 })
  }
  const result = await probeEngine({ hubUrl: 'http://h', sessionApiKey: 'k', fetchImpl })
  assert.equal(result.state, EngineState.HEALTHY)
  assert.deepEqual(seen, [{ url: `http://h${READINESS_PATH}`, key: 'k' }])
})

// ── process helpers ──────────────────────────────────────────────────────────

test('parseNetstatListeners finds IPv4+IPv6 listeners on localized Windows by wildcard foreign address', () => {
  const text = [
    '  TCP    127.0.0.1:28080        0.0.0.0:0              ABHÖREN         4242',
    '  TCP    127.0.0.1:280800       0.0.0.0:0              LISTENING       1',
    '  TCP    127.0.0.1:51000        127.0.0.1:28080        ESTABLISHED     77',
    '  TCP    127.0.0.1:28080        127.0.0.1:51000        ESTABLISHED     4242',
    '  TCP    [::1]:28080            [::]:0                 LISTENING       5151',
    '  UDP    0.0.0.0:28080          *:*                                    9'
  ].join('\r\n')
  assert.deepEqual(parseNetstatListeners(text, 28080), [4242, 5151])
})

test("isMswHubCommand only matches this install's ingress/static server", () => {
  const install = { scriptsDir: join(RES, 'app', 'scripts') }
  assert.equal(
    isMswHubCommand(`node.exe "${join(install.scriptsDir, 'ingress.mjs')}" --port 28080`, install),
    true
  )
  assert.equal(isMswHubCommand('node.exe C:\\other\\ingress.mjs', install), false)
})

// ── state files ──────────────────────────────────────────────────────────────

test('acquireStartLock reclaims a lock whose owner died and refuses one held by a live owner', async () => {
  mkdirSync(dirname(paths.startLock()), { recursive: true })
  writeFileSync(paths.startLock(), JSON.stringify({ pid: 999_999 }))
  const lock = await acquireStartLock({ isOwnerAlive: async () => false })
  assert.ok(lock)
  assert.equal(await acquireStartLock({ isOwnerAlive: async () => true }), null)
  lock.release()
  assert.equal(existsSync(paths.startLock()), false)
})

test('acquireStartLock waits on a fresh half-written lock but reclaims an old one', async () => {
  writeFileSync(paths.startLock(), '')
  assert.equal(await acquireStartLock({ isOwnerAlive: async () => false }), null)
  const old = new Date(Date.now() - 60_000)
  utimesSync(paths.startLock(), old, old)
  const lock = await acquireStartLock({ isOwnerAlive: async () => false })
  assert.ok(lock)
  lock.release()
})

test('a start lock handed to the supervisor survives the client and is released by the supervisor', async () => {
  const lock = await acquireStartLock({ isOwnerAlive: async () => false })
  lock.transferTo(4242)
  assert.equal(JSON.parse(readFileSync(paths.startLock(), 'utf8')).pid, 4242)
  // Another client sees a live owner (the booting supervisor) and must wait.
  assert.equal(await acquireStartLock({ isOwnerAlive: async (pid) => pid === 4242 }), null)
  releaseStartLockHeldBy(4242)
  assert.equal(existsSync(paths.startLock()), false)
})

test('clearOwnRuntimeRecord leaves a record owned by the desktop app untouched', () => {
  writeJsonAtomic(paths.runtimeRecord(), { owner: 'desktop', pid: 123 })
  clearOwnRuntimeRecord(123)
  assert.equal(JSON.parse(readFileSync(paths.runtimeRecord(), 'utf8')).owner, 'desktop')
  writeJsonAtomic(paths.runtimeRecord(), { owner: 'msw-orca', pid: 123 })
  clearOwnRuntimeRecord(123)
  assert.equal(existsSync(paths.runtimeRecord()), false)
})

// ── ensureEngine wait loop ───────────────────────────────────────────────────

/** Fake deps driven by a scripted sequence of probe states. */
function scenario({ probes, lockResults = [], supervisorStates = [], aliveFn = () => true }) {
  const log = { spawned: 0, released: 0, lockAttempts: 0 }
  let p = 0
  let s = 0
  const deps = {
    resolveInstall: () => ({ version: 'test' }),
    loggedIn: () => true,
    probe: async () => ({ state: probes[Math.min(p++, probes.length - 1)] }),
    // Before a spawn nobody supervises; after it, our supervisor reports `phase` (running unless scripted).
    readSupervisor: async () =>
      log.spawned ? (supervisorStates[s++] ?? { phase: 'running' }) : null,
    acquireLock: async () => {
      const ok = lockResults[log.lockAttempts++] ?? true
      return ok
        ? { transferTo: (pid) => (log.transferredTo = pid), release: () => (log.released += 1) }
        : null
    },
    spawnSupervisor: async () => {
      log.spawned += 1
      return { pid: 4242, logOffset: 0 }
    },
    isAlive: aliveFn,
    sleep: async () => {},
    now: () => 0
  }
  return { deps, log }
}

const { HEALTHY, STARTING, DOWN, AUTH_FAILED } = EngineState

test('ensureEngine attaches to a healthy engine without locking or spawning', async () => {
  const { deps, log } = scenario({ probes: [HEALTHY] })
  assert.deepEqual(await ensureEngine({ deps }), {
    loggedIn: true,
    mswVersion: 'test',
    attached: true,
    started: false
  })
  assert.equal(log.spawned + log.lockAttempts, 0)
})

test('ensureEngine starts the engine once and releases the lock when it is healthy', async () => {
  const { deps, log } = scenario({ probes: [DOWN, DOWN, STARTING, HEALTHY] })
  const result = await ensureEngine({ deps })
  assert.equal(result.started, true)
  assert.equal(log.spawned, 1)
  assert.equal(log.transferredTo, 4242, 'lock handed to the spawned supervisor')
  assert.equal(log.released, 1)
})

test('ensureEngine returns a started engine only after the supervisor finished pinning the gateway', async () => {
  const { deps } = scenario({
    probes: [DOWN, DOWN, HEALTHY],
    supervisorStates: [{ phase: 'starting' }, { phase: 'starting' }]
  })
  let polls = 0
  const probe = deps.probe
  deps.probe = async () => ((polls += 1), probe())
  const result = await ensureEngine({ deps })
  assert.equal(result.started, true)
  assert.equal(polls, 5, "two extra polls while phase was still 'starting'")
})

test('ensureEngine takes over when the client holding the lock died without starting anything', async () => {
  // Lock held by a live starter on the first two polls, then that starter dies and its lock is reclaimable.
  const { deps, log } = scenario({
    probes: [DOWN, DOWN, DOWN, DOWN, HEALTHY],
    lockResults: [false, false, true]
  })
  const result = await ensureEngine({ deps })
  assert.equal(result.started, true)
  assert.equal(log.spawned, 1)
})

test('ensureEngine does not spawn when the re-check under the lock shows the engine is already starting', async () => {
  const { deps, log } = scenario({ probes: [DOWN, STARTING, HEALTHY] })
  const result = await ensureEngine({ deps })
  assert.equal(result.attached, true)
  assert.equal(log.spawned, 0)
  assert.equal(log.released, 1)
})

test('ensureEngine tolerates a brief 401 during a key rotation but gives up after repeated 401s', async () => {
  const brief = scenario({ probes: [AUTH_FAILED, AUTH_FAILED, HEALTHY] })
  assert.equal((await ensureEngine({ deps: brief.deps })).attached, true)
  const stuck = scenario({ probes: [AUTH_FAILED] })
  await assert.rejects(ensureEngine({ deps: stuck.deps }), /rejected the local session key/)
})

test('ensureEngine fails fast and releases the lock when its supervisor dies during boot', async () => {
  const { deps, log } = scenario({ probes: [DOWN, DOWN, STARTING], aliveFn: () => false })
  await assert.rejects(ensureEngine({ deps }), /exited while starting/)
  assert.equal(log.released, 1)
})

test('ensureEngine times out instead of waiting forever', async () => {
  let clock = 0
  const { deps } = scenario({ probes: [STARTING] })
  deps.now = () => clock
  deps.sleep = async () => {
    clock += 1_000
  }
  await assert.rejects(ensureEngine({ deps, timeoutMs: 5_000 }), /did not become ready within 5 s/)
})

test('ensureEngine waits for a live starting supervisor to reach running before attaching', async () => {
  const { deps } = scenario({ probes: [HEALTHY] })
  const phases = ['starting', 'starting', 'running']
  let reads = 0
  deps.readSupervisor = async () => ({ phase: phases[Math.min(reads++, phases.length - 1)] })
  const result = await ensureEngine({ deps })
  assert.equal(result.attached, true)
  assert.equal(reads, 3)
})

test('ensureEngine attaches once a starting supervisor it waits on has died', async () => {
  const { deps } = scenario({ probes: [HEALTHY] })
  const states = [{ phase: 'starting' }, null]
  let reads = 0
  deps.readSupervisor = async () => states[Math.min(reads++, states.length - 1)]
  assert.equal((await ensureEngine({ deps })).attached, true)
  assert.equal(reads, 2)
})

test('ensureEngine does not wait forever on a supervisor stuck in starting', async () => {
  let clock = 0
  const { deps } = scenario({ probes: [HEALTHY] })
  deps.readSupervisor = async () => ({ phase: 'starting' })
  deps.now = () => clock
  deps.sleep = async () => {
    clock += 1_000
  }
  await assert.rejects(ensureEngine({ deps, timeoutMs: 5_000 }), /did not become ready within 5 s/)
})
