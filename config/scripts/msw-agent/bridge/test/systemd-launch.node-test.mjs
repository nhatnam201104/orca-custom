import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const fakeHome = mkdtempSync(join(tmpdir(), 'msw-orca-systemd-test-'))
process.env.USERPROFILE = fakeHome
process.env.HOME = fakeHome
// Empty dir: the real supervisor the fallback test spawns finds no install and exits, never touching /opt/MSW Agent.
process.env.MSW_AGENT_RESOURCES = fakeHome
after(() => rmSync(fakeHome, { recursive: true, force: true }))

const {
  buildSystemdRunArgs,
  isSystemdUserAvailable,
  launchSupervisorViaSystemd,
  stopSystemdUnit,
  systemdUnitOfPid
} = await import('../src/engine-systemd.mjs')
const { buildEngineEnv } = await import('../src/msw-install.mjs')
const { spawnSupervisor } = await import('../src/engine-manager.mjs')

const ok = (stdout = '') => ({ ok: true, stdout, stderr: '' })
const fail = (stderr = 'boom') => ({ ok: false, stdout: '', stderr })

test('buildEngineEnv strips ORCA_PROVIDER_TREE and PORT', () => {
  const env = buildEngineEnv(
    { binDir: 'B', nodeDir: 'N' },
    { PATH: '/bin', PORT: '1', ORCA_PROVIDER_TREE: 'tag', KEEP: 'x' },
    { platform: 'linux' }
  )
  assert.equal('ORCA_PROVIDER_TREE' in env, false)
  assert.equal('PORT' in env, false)
  assert.equal(env.KEEP, 'x')
})

test('systemd is only used on Linux with a reachable user manager and no opt-out', async () => {
  assert.equal(await isSystemdUserAvailable({ platform: 'darwin', exec: async () => ok() }), false)
  assert.equal(await isSystemdUserAvailable({ platform: 'win32', exec: async () => ok() }), false)
  assert.equal(
    await isSystemdUserAvailable({ platform: 'linux', env: {}, exec: async () => fail() }),
    false
  )
  assert.equal(
    await isSystemdUserAvailable({
      platform: 'linux',
      env: { MSW_ENGINE_NO_SYSTEMD: '1' },
      exec: async () => ok('259')
    }),
    false
  )
  assert.equal(
    await isSystemdUserAvailable({ platform: 'linux', env: {}, exec: async () => ok('259') }),
    true
  )
})

test('systemd-run args pass env by name only, never values, and skip invalid names', () => {
  const args = buildSystemdRunArgs({
    unit: 'u.service',
    nodeExe: '/n/node',
    supervisorScript: '/s.mjs',
    logFile: '/l.log',
    env: { SECRET: 'p@ss "w\\rd"\n$x', 'BAD-NAME': '1', NUL: 'a\0b' }
  })
  assert.ok(args.includes('--setenv=SECRET'))
  assert.equal(
    args.some((a) => a.includes('p@ss')),
    false
  )
  assert.equal(
    args.some((a) => a.includes('BAD-NAME') || a.includes('NUL')),
    false
  )
  assert.ok(args.includes('--property=StandardOutput=append:/l.log'))
  assert.ok(args.includes('--property=StandardError=append:/l.log'))
  assert.ok(
    args.includes('--collect') && args.includes('--user') && args.includes('--service-type=exec')
  )
  assert.deepEqual(args.slice(-3), ['--', '/n/node', '/s.mjs'])
})

test('launch hands systemd-run the real env values and resolves the unit main pid', async () => {
  const calls = []
  const exec = async (cmd, args, opts) => {
    calls.push({ cmd, args, opts })
    return cmd === 'systemctl' ? ok('4321\n') : ok()
  }
  const env = { SECRET: 'a b\n"c"', PATH: '/bin' }
  const result = await launchSupervisorViaSystemd(
    { nodeExe: '/n', supervisorScript: '/s', logFile: '/l', env },
    { exec, unit: 'msw-orca-engine-1.service' }
  )
  assert.deepEqual(result, { pid: 4321, unit: 'msw-orca-engine-1.service' })
  assert.equal(calls[0].cmd, 'systemd-run')
  assert.equal(calls[0].opts.env.SECRET, 'a b\n"c"')
  assert.deepEqual(calls[1].args.slice(-2), ['--value', 'msw-orca-engine-1.service'])
})

test('launch gives each call a distinct unit name by default', async () => {
  const units = []
  const exec = async (cmd, args) => {
    if (cmd === 'systemd-run') {
      units.push(args.find((a) => a.startsWith('--unit=')))
    }
    return cmd === 'systemctl' ? ok('7') : ok()
  }
  const input = { nodeExe: '/n', supervisorScript: '/s', logFile: '/l', env: {} }
  await launchSupervisorViaSystemd(input, { exec })
  await launchSupervisorViaSystemd(input, { exec })
  assert.notEqual(units[0], units[1])
  assert.match(units[0], /^--unit=msw-orca-engine-.+\.service$/)
})

test('launch throws on systemd-run failure and stops the unit when no main pid is reported', async () => {
  await assert.rejects(
    launchSupervisorViaSystemd(
      { nodeExe: '/n', supervisorScript: '/s', logFile: '/l', env: {} },
      { exec: async () => fail('no bus') }
    ),
    /systemd-run failed: no bus/
  )
  const calls = []
  await assert.rejects(
    launchSupervisorViaSystemd(
      { nodeExe: '/n', supervisorScript: '/s', logFile: '/l', env: {} },
      {
        unit: 'x.service',
        exec: async (cmd, args) => {
          calls.push(args.join(' '))
          return cmd === 'systemctl' && args.includes('show') ? ok('0\n') : ok()
        }
      }
    ),
    /no main pid/
  )
  assert.ok(calls.some((c) => c === '--user stop x.service'))
})

test('systemdUnitOfPid finds the engine unit in the cgroup and ignores other cgroups', async () => {
  const cgroup =
    '0::/user.slice/user-1000.slice/user@1000.service/app.slice/msw-orca-engine-17-ab12cd.service\n'
  assert.equal(
    await systemdUnitOfPid(5, { platform: 'linux', readProc: async () => cgroup }),
    'msw-orca-engine-17-ab12cd.service'
  )
  assert.equal(
    await systemdUnitOfPid(5, {
      platform: 'linux',
      readProc: async () => '0::/user.slice/app-orca.scope\n'
    }),
    null
  )
  assert.equal(
    await systemdUnitOfPid(5, {
      platform: 'linux',
      readProc: async () => {
        throw new Error('gone')
      }
    }),
    null
  )
  assert.equal(
    await systemdUnitOfPid(5, { platform: 'darwin', readProc: async () => cgroup }),
    null
  )
})

test('stopSystemdUnit stops the unit and is a no-op without one', async () => {
  const calls = []
  assert.equal(
    await stopSystemdUnit('a.service', { exec: async (_c, a) => (calls.push(a), ok()) }),
    true
  )
  assert.deepEqual(calls[0], ['--user', 'stop', 'a.service'])
  assert.equal(
    await stopSystemdUnit(null, { exec: async () => assert.fail('must not run') }),
    false
  )
})

const INSTALL = { version: 't', nodeExe: process.execPath, binDir: 'B', nodeDir: 'N' }

test('spawnSupervisor uses the systemd launch when available', async () => {
  let launched
  const result = await spawnSupervisor(INSTALL, {
    isAvailable: async () => true,
    launch: async (opts) => ((launched = opts), { pid: 99, unit: 'u' })
  })
  assert.equal(result.pid, 99)
  assert.equal(launched.nodeExe, process.execPath)
  assert.match(launched.supervisorScript, /engine-supervisor\.mjs$/)
  assert.equal('ORCA_PROVIDER_TREE' in launched.env, false)
})

test('spawnSupervisor falls back to the double-fork launcher when systemd is unavailable or fails', async () => {
  // The fallback launches the real supervisor script, which fails fast without an MSW install; we only need its pid.
  for (const systemd of [
    { isAvailable: async () => false, launch: async () => assert.fail('must not launch') },
    {
      isAvailable: async () => true,
      launch: async () => {
        throw new Error('no bus')
      }
    }
  ]) {
    const { pid } = await spawnSupervisor(INSTALL, systemd)
    assert.ok(Number.isInteger(pid) && pid > 0)
    try {
      process.kill(pid, 'SIGKILL')
    } catch {}
  }
  const { paths } = await import('../src/state-files.mjs')
  assert.match(
    readFileSync(paths.supervisorLog(), 'utf8'),
    /systemd launch failed, using fallback: no bus/
  )
})

test('undefined and null env values are not forwarded as empty variables', async () => {
  const env = { KEEP: '1', GONE: undefined, NIL: null }
  const args = buildSystemdRunArgs({
    unit: 'u',
    nodeExe: '/n',
    supervisorScript: '/s',
    logFile: '/l',
    env
  })
  assert.ok(args.includes('--setenv=KEEP'))
  assert.equal(
    args.some((a) => a.includes('GONE') || a.includes('NIL')),
    false
  )
  let childEnv
  await launchSupervisorViaSystemd(
    { nodeExe: '/n', supervisorScript: '/s', logFile: '/l', env },
    {
      exec: async (cmd, _a, opts) => {
        childEnv ??= opts.env
        return cmd === 'systemctl' ? ok('5') : ok()
      }
    }
  )
  assert.deepEqual(childEnv, { KEEP: '1' })
})

test('the transient unit unsets PORT and ORCA_PROVIDER_TREE even if the user manager has them', () => {
  const args = buildSystemdRunArgs({
    unit: 'u',
    nodeExe: '/n',
    supervisorScript: '/s',
    logFile: '/l',
    env: {}
  })
  assert.ok(args.includes('--property=UnsetEnvironment=PORT ORCA_PROVIDER_TREE'))
})

test('a failed systemd-run reports the underlying error text', async () => {
  await assert.rejects(
    launchSupervisorViaSystemd(
      { nodeExe: '/n', supervisorScript: '/s', logFile: '/l', env: {} },
      { exec: async () => fail('spawn systemd-run ENOENT') }
    ),
    /systemd-run failed: spawn systemd-run ENOENT/
  )
})

test('a systemd-run timeout stops the possibly queued unit before failing', async () => {
  const stopped = []
  await assert.rejects(
    launchSupervisorViaSystemd(
      { nodeExe: '/n', supervisorScript: '/s', logFile: '/l', env: { A: '1' } },
      {
        unit: 't.service',
        exec: async (cmd, args, opts) => {
          if (cmd === 'systemd-run') {
            return { ...fail('timed out'), timedOut: true }
          }
          stopped.push({ args, env: opts.env })
          return ok()
        }
      }
    ),
    /systemd-run failed/
  )
  assert.deepEqual(stopped, [{ args: ['--user', 'stop', 't.service'], env: { A: '1' } }])
})

test('systemctl calls use the same env as systemd-run so the same user bus is addressed', async () => {
  const seen = []
  await isSystemdUserAvailable({
    platform: 'linux',
    env: { XDG_RUNTIME_DIR: '/run/user/9' },
    exec: async (_c, _a, opts) => (seen.push(opts.env), ok('259'))
  })
  await launchSupervisorViaSystemd(
    {
      nodeExe: '/n',
      supervisorScript: '/s',
      logFile: '/l',
      env: { XDG_RUNTIME_DIR: '/run/user/9' }
    },
    { exec: async (_c, _a, opts) => (seen.push(opts.env), ok('5')) }
  )
  assert.equal(seen.length, 3)
  assert.ok(seen.every((e) => e.XDG_RUNTIME_DIR === '/run/user/9'))
})

test('systemdUnitOfPid only matches a whole cgroup path segment', async () => {
  const lookalike = '0::/user.slice/xmsw-orca-engine-1-ab.service-evil/other\n'
  assert.equal(
    await systemdUnitOfPid(5, { platform: 'linux', readProc: async () => lookalike }),
    null
  )
})
