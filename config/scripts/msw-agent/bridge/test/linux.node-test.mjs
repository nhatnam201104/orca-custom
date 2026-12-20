/**
 * Linux shapes of the bridge, driven through injected platform / env / home / exists / exec
 * so they run on any host (including Windows CI and developer machines).
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  statSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// Isolate every state file (~/.msw-agent-v2/...) from the real user profile.
const fakeHome = mkdtempSync(join(tmpdir(), 'msw-orca-linux-test-'))
process.env.USERPROFILE = fakeHome
process.env.HOME = fakeHome

const {
  buildEngineEnv,
  candidateResourceDirs,
  isVersionBelow,
  mswAppLauncher,
  mswVersionWarning,
  resolveMswInstall
} = await import('../src/msw-install.mjs')
const {
  findPortOwnerPids,
  getProcessCommandLine,
  isProcessIdentity,
  killProcessTree,
  parseProcCmdline,
  parseProcessTable,
  parseSsListeners,
  processTreeOf
} = await import('../src/process-utils.mjs')
const { engineReadyTimeoutMs } = await import('../src/engine-supervisor-constants.mjs')
const { installShims, shellQuote, shimsFor } = await import('../src/shim.mjs')
const { EngineState } = await import('../src/engine-client.mjs')
const { ensureEngine } = await import('../src/engine-manager.mjs')

const bridgeDir = join(import.meta.dirname, '..')
const LINUX_RES = '/opt/MSW Agent/resources'
const LINUX = { platform: 'linux', arch: 'x64', env: {}, home: '/home/u' }

/** `exists` over a fixed list of files and folders (compared after path normalisation). */
function fakeFs(...paths) {
  const known = new Set(paths.map((p) => join(p)))
  return (p) => known.has(join(p))
}

const REQUIRED = [
  join(LINUX_RES, 'app', 'scripts', 'dev-with-automation.mjs'),
  join(LINUX_RES, 'app', 'scripts', 'msw-gateway.mjs'),
  join(LINUX_RES, 'app', 'lib', 'engine-ports.mjs')
]
// The .deb layout (2.0.50): app/, bin/ (uv, uvx), node/ (bin/node, lib/), no python-runtime/.
const DEB_FILES = [
  LINUX_RES,
  ...REQUIRED,
  join(LINUX_RES, 'bin'),
  join(LINUX_RES, 'node'),
  join(LINUX_RES, 'node', 'bin', 'node')
]
const readerOf = (files) => (file) => {
  const text = files[join(file)]
  if (text === undefined) {
    throw new Error(`ENOENT ${file}`)
  }
  return text
}
const versionFile = (version) => ({
  [join(LINUX_RES, 'app', 'package.json')]: JSON.stringify({ version })
})

// ── install discovery ────────────────────────────────────────────────────────

test('Linux candidates are the .deb locations, after the MSW_AGENT_RESOURCES override', () => {
  assert.deepEqual(candidateResourceDirs({ platform: 'linux', env: {}, home: '/home/u' }), [
    '/opt/MSW Agent/resources',
    '/usr/lib/msw-agent/resources'
  ])
  assert.deepEqual(
    candidateResourceDirs({ platform: 'linux', env: { MSW_AGENT_RESOURCES: '/x/res' } })[0],
    '/x/res'
  )
})

test('a Linux install without python-runtime still resolves; pythonRuntimeDir is null', () => {
  const install = resolveMswInstall({
    ...LINUX,
    exists: fakeFs(...DEB_FILES),
    readText: readerOf(versionFile('2.0.63'))
  })
  assert.equal(install.resourcesDir, LINUX_RES)
  assert.equal(install.pythonRuntimeDir, null)
  assert.equal(install.pythonPlatform, null)
  assert.equal(install.version, '2.0.63')
  assert.deepEqual([...install.warnings], [])
})

test('Linux resolves the bundled node to node/bin/node and uv to bin/', () => {
  const install = resolveMswInstall({
    ...LINUX,
    exists: fakeFs(...DEB_FILES),
    readText: readerOf(versionFile('2.0.63'))
  })
  assert.equal(install.nodeExe, join(LINUX_RES, 'node', 'bin', 'node'))
  assert.equal(install.nodeBinDir, join(LINUX_RES, 'node', 'bin'))
  assert.equal(install.binDir, join(LINUX_RES, 'bin'))
})

test('a Linux install with no bundled node reports nodeExe null instead of failing', () => {
  const install = resolveMswInstall({
    ...LINUX,
    exists: fakeFs(LINUX_RES, ...REQUIRED, join(LINUX_RES, 'bin'))
  })
  assert.equal(install.nodeExe, null)
})

test('buildEngineEnv on Linux puts uv and node/bin first and leaves MSW_PYTHON_RUNTIME unset', () => {
  const install = resolveMswInstall({ ...LINUX, exists: fakeFs(...DEB_FILES) })
  const env = buildEngineEnv(install, { PATH: '/usr/bin:/bin', PORT: '9' }, { platform: 'linux' })
  assert.equal(env.PATH, [install.binDir, install.nodeBinDir, '/usr/bin', '/bin'].join(':'))
  assert.equal('MSW_PYTHON_RUNTIME' in env, false)
  assert.equal(env.PORT, undefined)
  assert.equal(env.MSW_STACK_DETACHED, '1')
  assert.equal(
    buildEngineEnv(install, env, { platform: 'linux' }).PATH,
    env.PATH,
    'applying twice must not grow PATH'
  )
})

test('an explicit MSW_PYTHON_RUNTIME is kept even without a bundled runtime', () => {
  const install = resolveMswInstall({ ...LINUX, exists: fakeFs(...DEB_FILES) })
  const env = buildEngineEnv(install, { PATH: '/bin', MSW_PYTHON_RUNTIME: '/my/python' })
  assert.equal(env.MSW_PYTHON_RUNTIME, '/my/python')
})

test('a Linux install with a python-runtime manifest reads it and sets MSW_PYTHON_RUNTIME', () => {
  const manifest = join(LINUX_RES, 'python-runtime', 'manifest.json')
  const install = resolveMswInstall({
    ...LINUX,
    exists: fakeFs(...DEB_FILES, manifest),
    readText: readerOf({
      ...versionFile('2.0.63'),
      [manifest]: JSON.stringify({ platform: 'linux', pythonRelativePath: 'python/bin/python3' })
    })
  })
  assert.equal(install.pythonRuntimeDir, join(LINUX_RES, 'python-runtime'))
  assert.equal(install.pythonPlatform, 'linux')
  assert.equal(install.pythonRelativePath, 'python/bin/python3')
  assert.deepEqual([...install.warnings], [])
  const env = buildEngineEnv(install, { PATH: '/bin' }, { platform: 'linux' })
  assert.equal(env.MSW_PYTHON_RUNTIME, install.pythonRuntimeDir)
})

test('a python-runtime built for another platform warns but is still used', () => {
  const manifest = join(LINUX_RES, 'python-runtime', 'manifest.json')
  const install = resolveMswInstall({
    ...LINUX,
    exists: fakeFs(...DEB_FILES, manifest),
    readText: readerOf({
      ...versionFile('2.0.63'),
      [manifest]: JSON.stringify({ platform: 'win32', pythonRelativePath: 'python/python.exe' })
    })
  })
  assert.equal(install.pythonRuntimeDir, join(LINUX_RES, 'python-runtime'))
  assert.equal(install.warnings.length, 1)
  assert.match(install.warnings[0], /win32.*linux/)
})

test('a missing required MSW file is named in the error; python-runtime is not required', () => {
  const exists = fakeFs(LINUX_RES, REQUIRED[0], REQUIRED[1])
  assert.throws(
    () => resolveMswInstall({ ...LINUX, exists }),
    (err) =>
      /incomplete or incompatible/.test(err.message) &&
      /engine-ports.mjs/.test(err.message) &&
      !/manifest.json/.test(err.message)
  )
})

test('"not installed" on Linux names every path it tried', () => {
  assert.throws(
    () =>
      resolveMswInstall({ ...LINUX, env: { MSW_AGENT_RESOURCES: '/x/res' }, exists: () => false }),
    (err) =>
      err.message.includes('/x/res') &&
      err.message.includes('/opt/MSW Agent/resources') &&
      err.message.includes('/usr/lib/msw-agent/resources')
  )
})

// ── version self-check ───────────────────────────────────────────────────────

test('isVersionBelow compares numerically, not as text', () => {
  assert.equal(isVersionBelow('2.0.50'), true)
  assert.equal(isVersionBelow('2.0.62'), true)
  assert.equal(isVersionBelow('2.0.63'), false)
  assert.equal(isVersionBelow('2.0.100'), false)
  assert.equal(isVersionBelow('2.1.0'), false)
  assert.equal(isVersionBelow('3.0.0'), false)
  assert.equal(isVersionBelow('1.99.99'), true)
  assert.equal(isVersionBelow('2.0.63-beta.1'), false)
  assert.equal(isVersionBelow('unknown'), null)
})

test('an MSW Agent older than 2.0.63 warns (never fails); newer or unknown stays quiet', () => {
  const install = (version) =>
    resolveMswInstall({
      ...LINUX,
      exists: fakeFs(...DEB_FILES),
      readText: readerOf(versionFile(version))
    })
  const old = install('2.0.50')
  assert.equal(old.version, '2.0.50')
  assert.match(old.warnings[0], /2\.0\.50.*older than 2\.0\.63/)
  assert.deepEqual([...install('2.0.64').warnings], [])
  assert.equal(mswVersionWarning('unknown'), null)
  assert.equal(install('unknown').version, 'unknown')
})

// ── MSW desktop app launcher (msw-acp login) ─────────────────────────────────

test('login opens the .deb wrapper when it exists, else msw-agent from PATH', () => {
  const install = { resourcesDir: LINUX_RES }
  assert.deepEqual(
    mswAppLauncher(install, {
      platform: 'linux',
      exists: fakeFs(join('/opt/MSW Agent', 'msw-agent'))
    }),
    { command: join('/opt/MSW Agent', 'msw-agent'), args: [] }
  )
  assert.deepEqual(mswAppLauncher(install, { platform: 'linux', exists: () => false }), {
    command: 'msw-agent',
    args: []
  })
})

test('login on Windows still launches MSW Agent.exe next to resources', () => {
  const resourcesDir = join(
    'C:',
    'Users',
    'u',
    'AppData',
    'Local',
    'Programs',
    'MSW Agent',
    'resources'
  )
  assert.deepEqual(mswAppLauncher({ resourcesDir }, { platform: 'win32' }), {
    command: join(resourcesDir, '..', 'MSW Agent.exe'),
    args: []
  })
})

// ── process-utils: Linux branch with a mocked exec ───────────────────────────

const execReturning = (table) => {
  const calls = []
  const exec = async (command, args) => {
    calls.push([command, ...args])
    const result = table[command]
    return typeof result === 'function' ? result(args) : (result ?? { ok: false, stdout: '' })
  }
  return { exec, calls }
}

const SS_OUTPUT = [
  'LISTEN 0 511 127.0.0.1:28080 0.0.0.0:* users:(("node",pid=4321,fd=19))',
  'LISTEN 0 4096 0.0.0.0:28000 0.0.0.0:* users:(("agent-server",pid=555,fd=7))',
  'LISTEN 0 4096 [::]:28080 [::]:* users:(("node",pid=4321,fd=20),("node",pid=4322,fd=20))',
  'LISTEN 0 128 0.0.0.0:22 0.0.0.0:*',
  ''
].join('\n')

test('parseSsListeners reads pids of the matching port only, IPv4 and IPv6', () => {
  assert.deepEqual(parseSsListeners(SS_OUTPUT, 28080), [4321, 4322])
  assert.deepEqual(parseSsListeners(SS_OUTPUT, 28000), [555])
  assert.deepEqual(parseSsListeners(SS_OUTPUT, 2808), [], 'a port suffix is not a match')
  assert.deepEqual(parseSsListeners('', 28080), [])
})

test('findPortOwnerPids on Linux uses ss', async () => {
  const { exec, calls } = execReturning({ ss: { ok: true, stdout: SS_OUTPUT } })
  assert.deepEqual(await findPortOwnerPids(28080, { platform: 'linux', exec }), [4321, 4322])
  assert.deepEqual(calls, [['ss', '-H', '-ltnp']])
})

test('findPortOwnerPids on Linux falls back to lsof when ss is missing or sees nothing', async () => {
  const lsof = { ok: true, stdout: '777\n' }
  for (const ss of [
    { ok: false, stdout: '' },
    { ok: true, stdout: SS_OUTPUT }
  ]) {
    const { exec, calls } = execReturning({ ss, lsof })
    const port = ss.ok ? 28999 : 28080
    assert.deepEqual(await findPortOwnerPids(port, { platform: 'linux', exec }), [777])
    assert.deepEqual(calls.at(-1), ['lsof', '-ti', `tcp:${port}`, '-sTCP:LISTEN'])
  }
})

test('findPortOwnerPids keeps netstat on Windows and lsof on macOS', async () => {
  const win = execReturning({
    netstat: { ok: true, stdout: '  TCP    0.0.0.0:28080    0.0.0.0:0    LISTENING    99\n' }
  })
  assert.deepEqual(await findPortOwnerPids(28080, { platform: 'win32', exec: win.exec }), [99])
  assert.deepEqual(win.calls, [['netstat', '-ano']])
  const mac = execReturning({ lsof: { ok: true, stdout: '5 6\n' } })
  assert.deepEqual(await findPortOwnerPids(28080, { platform: 'darwin', exec: mac.exec }), [5, 6])
  assert.equal(mac.calls.length, 1)
})

test('parseProcCmdline joins NUL-separated arguments', () => {
  assert.equal(
    parseProcCmdline('/opt/MSW Agent/resources/node/bin/node\0/x/engine-supervisor.mjs\0'),
    '/opt/MSW Agent/resources/node/bin/node /x/engine-supervisor.mjs'
  )
})

test('getProcessCommandLine on Linux reads /proc/<pid>/cmdline and only then asks ps', async () => {
  const { exec, calls } = execReturning({ ps: { ok: true, stdout: 'from-ps\n' } })
  const readProc = async (file) => {
    assert.equal(file, '/proc/42/cmdline')
    return 'node\0/a b/engine-supervisor.mjs\0'
  }
  assert.equal(
    await getProcessCommandLine(42, { platform: 'linux', exec, readProc }),
    'node /a b/engine-supervisor.mjs'
  )
  assert.equal(calls.length, 0)
  const gone = async () => {
    throw new Error('ENOENT')
  }
  assert.equal(
    await getProcessCommandLine(42, { platform: 'linux', exec, readProc: gone }),
    'from-ps'
  )
  assert.deepEqual(calls[0], ['ps', '-p', '42', '-o', 'command='])
  const empty = async () => ''
  assert.equal(
    await getProcessCommandLine(42, { platform: 'linux', exec, readProc: empty }),
    'from-ps'
  )
})

test('getProcessCommandLine on Windows still goes through PowerShell, never /proc', async () => {
  const { exec, calls } = execReturning({ powershell: { ok: true, stdout: 'node.exe x\r\n' } })
  const readProc = async () => assert.fail('must not read /proc on Windows')
  assert.equal(await getProcessCommandLine(7, { platform: 'win32', exec, readProc }), 'node.exe x')
  assert.equal(calls[0][0], 'powershell')
  assert.match(calls[0].join(' '), /Win32_Process -Filter "ProcessId=7"/)
  assert.equal(await getProcessCommandLine(-1, { platform: 'linux', exec, readProc }), '')
})

test('isProcessIdentity needs a live pid whose command line matches', async () => {
  const readProc = async () => 'node\0/x/engine-supervisor.mjs\0'
  const deps = { platform: 'linux', readProc, isAlive: () => true }
  assert.equal(await isProcessIdentity(5, /engine-supervisor\.mjs/, deps), true)
  assert.equal(await isProcessIdentity(5, /something-else/, deps), false)
  assert.equal(
    await isProcessIdentity(5, /engine-supervisor/, { ...deps, isAlive: () => false }),
    false
  )
})

const PS_TABLE = [
  '    1     0     1', //                init
  '  100     1   100', //                supervisor (group leader, detached)
  '  101   100   100', //                its child, same group
  '  102   101   102', //                grandchild that made its own group
  '  200     1   200', //                unrelated
  '  300   100   300' //                 child in its own group
].join('\n')

test('parseProcessTable and processTreeOf walk the parent/child tree', () => {
  const table = parseProcessTable(`${PS_TABLE}\ngarbage line\n`)
  assert.equal(table.length, 6)
  assert.deepEqual(processTreeOf(table, 100), [100, 101, 300, 102])
  assert.deepEqual(processTreeOf(table, 200), [200])
})

// Process groups of PS_TABLE: 100 leads {100, 101}; 102 and 300 lead their own.
const GROUPS = { 100: [100, 101], 102: [102], 300: [300] }

/** A kill/isAlive pair over live pids; `survivors` ignore SIGTERM. */
function fakeSignals({ survivors = [] } = {}) {
  const alive = new Set([100, 101, 102, 300])
  const sent = []
  const kill = (target, sig) => {
    sent.push([target, sig])
    for (const pid of target < 0 ? (GROUPS[-target] ?? []) : [target]) {
      if (sig === 'SIGKILL' || !survivors.includes(pid)) {
        alive.delete(pid)
      }
    }
  }
  return { sent, kill, isAlive: (pid) => alive.has(pid) }
}

test('killProcessTree on Linux sends SIGTERM to the group and every descendant, no SIGKILL when they exit', async () => {
  const { exec, calls } = execReturning({ ps: { ok: true, stdout: PS_TABLE } })
  const signals = fakeSignals()
  await killProcessTree(100, { platform: 'linux', exec, ...signals, pause: async () => {} })
  assert.deepEqual(calls, [['ps', '-e', '-o', 'pid=,ppid=,pgid=']])
  const terms = signals.sent.filter(([, sig]) => sig === 'SIGTERM').map(([pid]) => pid)
  assert.ok(terms.includes(-100), 'the supervisor leads its own group')
  assert.ok(terms.includes(-300) && terms.includes(-102), 'descendants that lead groups too')
  for (const pid of [100, 101, 102, 300]) {
    assert.ok(terms.includes(pid), `SIGTERM to ${pid}`)
  }
  assert.ok(!terms.includes(200), 'unrelated process untouched')
  assert.ok(!signals.sent.some(([, sig]) => sig === 'SIGKILL'))
})

test('killProcessTree escalates to SIGKILL only for processes that survive the grace period', async () => {
  const { exec } = execReturning({ ps: { ok: true, stdout: PS_TABLE } })
  const signals = fakeSignals({ survivors: [101] })
  let waited = 0
  await killProcessTree(100, {
    platform: 'linux',
    exec,
    ...signals,
    graceMs: 300,
    pause: async (ms) => {
      waited += ms
    }
  })
  assert.ok(waited >= 300, 'waited out the grace period')
  assert.ok(signals.sent.some(([pid, sig]) => pid === 101 && sig === 'SIGKILL'))
})

test('killProcessTree does nothing for a dead pid and never signals pid 1 or itself', async () => {
  const { exec, calls } = execReturning({})
  const sent = []
  const kill = (...args) => sent.push(args)
  await killProcessTree(100, { platform: 'linux', exec, kill, isAlive: () => false })
  await killProcessTree(1, { platform: 'linux', exec, kill, isAlive: () => true })
  await killProcessTree(process.pid, { platform: 'linux', exec, kill, isAlive: () => true })
  assert.deepEqual([sent, calls], [[], []])
})

test('killProcessTree on Windows is still one taskkill /T /F', async () => {
  const { exec, calls } = execReturning({})
  const kill = () => assert.fail('no signals on Windows')
  await killProcessTree(100, { platform: 'win32', exec, kill, isAlive: () => true })
  assert.deepEqual(calls, [['taskkill', '/PID', '100', '/T', '/F']])
})

// ── readiness wait ───────────────────────────────────────────────────────────

test('the engine readiness wait is 20 min on Linux, 10 min elsewhere, and overridable in seconds', () => {
  assert.equal(engineReadyTimeoutMs({ env: {}, platform: 'linux' }), 20 * 60_000)
  assert.equal(engineReadyTimeoutMs({ env: {}, platform: 'win32' }), 10 * 60_000)
  assert.equal(engineReadyTimeoutMs({ env: {}, platform: 'darwin' }), 10 * 60_000)
  const env = { MSW_ENGINE_READY_TIMEOUT_SEC: '1800' }
  assert.equal(engineReadyTimeoutMs({ env, platform: 'linux' }), 1_800_000)
  for (const bad of ['', '0', '-5', 'soon']) {
    assert.equal(
      engineReadyTimeoutMs({ env: { MSW_ENGINE_READY_TIMEOUT_SEC: bad }, platform: 'linux' }),
      20 * 60_000
    )
  }
})

test('ensureEngine announces the Python download and reports progress while it waits', async () => {
  let clock = 0
  let polls = 0
  const messages = []
  const deps = {
    resolveInstall: () => ({ version: '2.0.63', pythonRuntimeDir: null, warnings: [] }),
    loggedIn: () => true,
    probe: async () => ({ state: ++polls > 45 ? EngineState.HEALTHY : EngineState.DOWN }),
    readSupervisor: async () => (polls > 45 ? { phase: 'running' } : null),
    acquireLock: async () => ({ transferTo() {}, release() {} }),
    spawnSupervisor: async () => ({ pid: 4242, logOffset: 0 }),
    isAlive: () => true,
    sleep: async () => {
      clock += 1_000
    },
    now: () => clock
  }
  const result = await ensureEngine({
    deps,
    timeoutMs: 20 * 60_000,
    onStatus: (msg) => messages.push(msg)
  })
  assert.equal(result.started, true)
  assert.match(messages[0], /Starting MSW 2\.0\.63 engine/)
  assert.match(messages[0], /downloads Python/)
  assert.ok(
    messages.some((m) => /Still starting the MSW engine \(\d+ s\)/.test(m)),
    messages.join('|')
  )
})

test('ensureEngine does not mention a Python download when Python is bundled', async () => {
  const messages = []
  let probes = 0
  const deps = {
    resolveInstall: () => ({ version: '2.0.63', pythonRuntimeDir: 'C:\\py', warnings: [] }),
    loggedIn: () => true,
    probe: async () => ({ state: ++probes > 2 ? EngineState.HEALTHY : EngineState.DOWN }),
    readSupervisor: async () => (probes > 2 ? { phase: 'running' } : null),
    acquireLock: async () => ({ transferTo() {}, release() {} }),
    spawnSupervisor: async () => ({ pid: 1, logOffset: 0 }),
    isAlive: () => true,
    sleep: async () => {},
    now: () => 0
  }
  await ensureEngine({ deps, onStatus: (msg) => messages.push(msg) })
  assert.ok(!messages.some((m) => /Python/.test(m)))
})

test('ensureEngine passes install warnings through to its result', async () => {
  const deps = {
    resolveInstall: () => ({ version: '2.0.50', warnings: ['too old'] }),
    loggedIn: () => true,
    probe: async () => ({ state: EngineState.HEALTHY })
  }
  assert.deepEqual((await ensureEngine({ deps })).warnings, ['too old'])
})

// ── shim ─────────────────────────────────────────────────────────────────────

test('the Windows shim is byte-for-byte what install-shim wrote before', () => {
  const [shim, ...rest] = shimsFor({
    platform: 'win32',
    nodeExe: 'C:\\n\\node.exe',
    bridgeDir: 'C:\\b'
  })
  assert.equal(rest.length, 0)
  assert.equal(shim.fileName, 'msw-acp.cmd')
  assert.equal(
    shim.body,
    `@echo off\r\n"C:\\n\\node.exe" "${join('C:\\b', 'src', 'msw-acp.mjs')}" %*\r\n`
  )
})

test('the Linux shim is an sh script exec-ing node with quoted absolute paths', () => {
  const shims = shimsFor({
    platform: 'linux',
    nodeExe: '/opt/MSW Agent/resources/node/bin/node',
    bridgeDir: '/home/u/orca/bridge'
  })
  assert.deepEqual(
    shims.map((s) => s.fileName),
    ['msw-acp', 'msw-engine']
  )
  const [acp] = shims
  const lines = acp.body.split('\n')
  assert.equal(lines[0], '#!/bin/sh')
  assert.match(
    lines[2],
    /^exec '\/opt\/MSW Agent\/resources\/node\/bin\/node' '.*msw-acp\.mjs' "\$@"$/
  )
  assert.equal(acp.mode, 0o755)
  assert.equal(shellQuote("it's"), `'it'\\''s'`)
})

test('installShims writes executable Linux shims, is idempotent and protects foreign files', () => {
  const home = mkdtempSync(join(tmpdir(), 'msw-orca-shim-'))
  const args = { platform: 'linux', home, nodeExe: '/n/node', bridgeDir: '/b' }
  const first = installShims(args)
  assert.deepEqual(
    first.map((r) => r.status),
    ['installed', 'installed']
  )
  const acp = join(home, '.msw-orca', 'bin', 'msw-acp')
  assert.match(readFileSync(acp, 'utf8'), /^#!\/bin\/sh\n/)
  if (process.platform !== 'win32') {
    assert.equal(statSync(acp).mode & 0o111, 0o111)
  }
  assert.deepEqual(
    installShims(args).map((r) => r.status),
    ['unchanged', 'unchanged']
  )

  writeFileSync(acp, '#!/bin/sh\necho stub\n')
  assert.deepEqual(
    installShims(args).map((r) => r.status),
    ['conflict', 'unchanged']
  )
  assert.match(readFileSync(acp, 'utf8'), /stub/)
  assert.deepEqual(
    installShims({ ...args, force: true }).map((r) => r.status),
    ['installed', 'unchanged']
  )
  assert.match(readFileSync(`${acp}.bak`, 'utf8'), /stub/)
})

// ── POSIX launchers (bin/msw-acp, bin/msw-engine) ────────────────────────────

const hasSh = spawnSync('sh', ['-c', 'exit 0']).status === 0

/** A fake Node.js: `-e` (the version probe) exits `probeExit`, anything else echoes its arguments. */
function writeFakeNode(file, { tag, probeExit = 0 }) {
  mkdirSync(join(file, '..'), { recursive: true })
  writeFileSync(
    file,
    `#!/bin/sh\nif [ "$1" = "-e" ]; then exit ${probeExit}; fi\necho "${tag}" "$@"\n`
  )
  chmodSync(file, 0o755)
}

/** POSIX form of a host path: Git Bash on Windows wants /c/Users/... */
function posix(file) {
  return process.platform === 'win32'
    ? spawnSync('cygpath', ['-u', file], { encoding: 'utf8' }).stdout.trim()
    : file
}

/**
 * Run `sh bin/<name> args` with MSW_AGENT_RESOURCES and PATH set inside sh: the environment of a
 * Windows child process cannot carry POSIX-style path lists.
 */
function runLauncher(name, args, { resources = '', pathDirs = [] } = {}) {
  const prologue = 'export MSW_AGENT_RESOURCES="$1" PATH="$2"; shift 2; exec sh "$@"'
  const path = [...pathDirs.map(posix), '/usr/bin', '/bin'].join(':')
  const result = spawnSync(
    'sh',
    [
      '-c',
      prologue,
      'sh',
      resources ? posix(resources) : '',
      path,
      posix(join(bridgeDir, 'bin', name)),
      ...args
    ],
    { encoding: 'utf8', env: { ...process.env, HOME: fakeHome } }
  )
  return { code: result.status, out: (result.stdout ?? '').trim(), err: result.stderr ?? '' }
}

test(
  'launcher prefers $MSW_AGENT_RESOURCES/node/bin/node, even with spaces in the path',
  { skip: !hasSh },
  () => {
    const resources = join(mkdtempSync(join(tmpdir(), 'msw res ')), 'resources')
    writeFakeNode(join(resources, 'node', 'bin', 'node'), { tag: 'BUNDLED' })
    const pathDir = mkdtempSync(join(tmpdir(), 'msw-path-'))
    writeFakeNode(join(pathDir, 'node'), { tag: 'FROM-PATH' })
    const env = { resources, pathDirs: [pathDir] }
    const acp = runLauncher('msw-acp', ['--version'], env)
    assert.equal(acp.code, 0, acp.err)
    assert.match(acp.out, /^BUNDLED .*msw-acp\.mjs --version$/)
    const engine = runLauncher('msw-engine', ['status'], env)
    assert.match(engine.out, /^BUNDLED .*cli\.mjs status$/)
  }
)

test(
  'launcher falls back to a recent node on PATH',
  { skip: !hasSh || existsSync('/opt/MSW Agent/resources/node/bin/node') },
  () => {
    const pathDir = mkdtempSync(join(tmpdir(), 'msw-path-'))
    writeFakeNode(join(pathDir, 'node'), { tag: 'FROM-PATH' })
    const result = runLauncher('msw-acp', ['acp'], { pathDirs: [pathDir] })
    assert.equal(result.code, 0, result.err)
    assert.match(result.out, /^FROM-PATH .*msw-acp\.mjs acp$/)
  }
)

test(
  'launcher refuses a node older than 20.11 and says what it looked for',
  { skip: !hasSh || existsSync('/opt/MSW Agent/resources/node/bin/node') },
  () => {
    const pathDir = mkdtempSync(join(tmpdir(), 'msw-path-'))
    writeFakeNode(join(pathDir, 'node'), { tag: 'OLD', probeExit: 1 })
    const result = runLauncher('msw-acp', ['--version'], { pathDirs: [pathDir] })
    assert.equal(result.code, 127)
    assert.equal(result.out, '', 'stdout stays clean: it carries ACP')
    assert.match(result.err, /no usable Node\.js/)
    assert.match(result.err, /\/opt\/MSW Agent\/resources\/node\/bin\/node/)
    assert.match(result.err, /20\.11/)
  }
)

test(
  'launcher works through a symlink (~/.local/bin/msw-acp -> bin/msw-acp)',
  { skip: !hasSh || process.platform === 'win32' },
  () => {
    const resources = join(mkdtempSync(join(tmpdir(), 'msw-res-')), 'resources')
    writeFakeNode(join(resources, 'node', 'bin', 'node'), { tag: 'BUNDLED' })
    const link = join(mkdtempSync(join(tmpdir(), 'msw-link-')), 'msw-acp')
    symlinkSync(join(bridgeDir, 'bin', 'msw-acp'), link)
    const result = spawnSync('sh', [link, '--version'], {
      encoding: 'utf8',
      env: { HOME: fakeHome, MSW_AGENT_RESOURCES: resources, PATH: '/usr/bin:/bin' }
    })
    assert.match(result.stdout, /^BUNDLED .*src[\\/]msw-acp\.mjs --version/)
  }
)

// ── scripts/check-install.mjs (used by install-linux.sh) ─────────────────────

function fakeResources({ withEnginePorts = true, version = '2.0.50' } = {}) {
  const resources = join(mkdtempSync(join(tmpdir(), 'msw check ')), 'resources')
  mkdirSync(join(resources, 'app', 'scripts'), { recursive: true })
  mkdirSync(join(resources, 'app', 'lib'), { recursive: true })
  writeFileSync(join(resources, 'app', 'scripts', 'dev-with-automation.mjs'), '')
  writeFileSync(join(resources, 'app', 'scripts', 'msw-gateway.mjs'), '')
  if (withEnginePorts) {
    writeFileSync(join(resources, 'app', 'lib', 'engine-ports.mjs'), '')
  }
  writeFileSync(join(resources, 'app', 'package.json'), JSON.stringify({ version }))
  return resources
}

function runCheckInstall(resources) {
  const result = spawnSync(process.execPath, [join(bridgeDir, 'scripts', 'check-install.mjs')], {
    encoding: 'utf8',
    env: { ...process.env, MSW_AGENT_RESOURCES: resources }
  })
  return { code: result.status, out: result.stdout, err: result.stderr }
}

test('check-install reports key=value facts and a python-less install as uv-download', () => {
  const resources = fakeResources()
  const { code, out, err } = runCheckInstall(resources)
  assert.equal(code, 0, err)
  const facts = Object.fromEntries(
    out
      .trim()
      .split(/\r?\n/)
      .map((line) => line.split(/=(.*)/s).slice(0, 2))
  )
  assert.equal(facts.version, '2.0.50')
  assert.equal(facts.resources, resources)
  assert.equal(facts.python, 'uv-download')
  assert.match(err, /warning: MSW Agent 2\.0\.50 is older than 2\.0\.63/)
})

test('check-install lists the paths tried and the required files when the install is unusable', () => {
  const { code, out, err } = runCheckInstall(fakeResources({ withEnginePorts: false }))
  assert.equal(code, 1)
  assert.equal(out, '')
  assert.match(err, /incomplete or incompatible/)
  assert.match(err, /Paths tried/)
  for (const file of [
    'app/scripts/dev-with-automation.mjs',
    'app/scripts/msw-gateway.mjs',
    'app/lib/engine-ports.mjs'
  ]) {
    assert.ok(err.includes(file), file)
  }
  assert.ok(!err.includes('python-runtime'), 'python-runtime is optional')
})
