/**
 * Launch the engine supervisor as a transient `systemd --user` service on Linux.
 *
 * Why: Orca runs the ACP bridge under `orca-provider-exec`, which sets
 * PR_SET_CHILD_SUBREAPER. A double-fork does not escape it: the orphaned
 * supervisor is reparented to that subreaper, which SIGKILLs it (and the whole
 * engine stack) once the bridge's chat ends. A service started by the user's
 * systemd manager is forked by systemd, outside the subreaper's tree.
 */
import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { randomBytes } from 'node:crypto'

const SYSTEMD_CMD_TIMEOUT_MS = 15_000
const UNIT_PREFIX = 'msw-orca-engine-'
const UNIT_FROM_CGROUP = new RegExp(`(${UNIT_PREFIX}[A-Za-z0-9_.-]+\\.service)`)
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/
export const DISABLE_SYSTEMD_ENV = 'MSW_ENGINE_NO_SYSTEMD'

function run(command, args, { env, timeout = SYSTEMD_CMD_TIMEOUT_MS } = {}) {
  return new Promise((resolve) => {
    execFile(
      command,
      args,
      { encoding: 'utf8', timeout, env, windowsHide: true },
      (err, stdout, stderr) =>
        resolve({ ok: !err, stdout: String(stdout ?? ''), stderr: String(stderr ?? '') })
    )
  })
}

/** True when a user systemd manager is reachable (not a container / non-systemd distro). */
export async function isSystemdUserAvailable({
  platform = process.platform,
  env = process.env,
  exec = run
} = {}) {
  if (platform !== 'linux' || env[DISABLE_SYSTEMD_ENV] === '1') {
    return false
  }
  return (await exec('systemctl', ['--user', 'show', '--property=Version', '--value'])).ok
}

/** Unique per launch, so a restart never collides with a unit that is still stopping. */
export function newUnitName() {
  return `${UNIT_PREFIX}${Date.now()}-${randomBytes(3).toString('hex')}.service`
}

/**
 * systemd-run argv for the supervisor. The environment is NOT put on argv: each
 * `--setenv=NAME` (no value) makes systemd-run copy NAME from its own process
 * environment, so secrets stay out of `ps` and need no quoting.
 */
export function buildSystemdRunArgs({ unit, nodeExe, supervisorScript, logFile, env }) {
  const names = Object.keys(env).filter((k) => ENV_NAME.test(k) && !String(env[k]).includes('\0'))
  return [
    '--user',
    '--quiet',
    '--collect',
    '--service-type=exec',
    `--unit=${unit}`,
    '--description=MSW engine supervisor (Orca bridge)',
    `--property=StandardOutput=append:${logFile}`,
    `--property=StandardError=append:${logFile}`,
    ...names.map((k) => `--setenv=${k}`),
    '--',
    nodeExe,
    supervisorScript
  ]
}

/** Resolves { pid, unit }; throws when systemd refuses or reports no main pid. */
export async function launchSupervisorViaSystemd(
  { nodeExe, supervisorScript, logFile, env },
  { exec = run, unit = newUnitName() } = {}
) {
  const started = await exec(
    'systemd-run',
    buildSystemdRunArgs({ unit, nodeExe, supervisorScript, logFile, env }),
    { env: Object.fromEntries(Object.entries(env).filter(([, v]) => !String(v).includes('\0'))) }
  )
  if (!started.ok) {
    throw new Error(`systemd-run failed: ${started.stderr.trim() || 'unknown error'}`)
  }
  const shown = await exec('systemctl', ['--user', 'show', '--property=MainPID', '--value', unit])
  const pid = Number(shown.stdout.trim())
  if (!shown.ok || !Number.isInteger(pid) || pid <= 0) {
    await exec('systemctl', ['--user', 'stop', unit])
    throw new Error(`systemd started ${unit} but reported no main pid`)
  }
  return { pid, unit }
}

/** The transient engine unit a pid runs in, read from its cgroup; null when it is not in one. */
export async function systemdUnitOfPid(
  pid,
  { platform = process.platform, readProc = (file) => readFile(file, 'utf8') } = {}
) {
  if (platform !== 'linux' || !Number.isInteger(pid) || pid <= 0) {
    return null
  }
  try {
    return UNIT_FROM_CGROUP.exec(await readProc(`/proc/${pid}/cgroup`))?.[1] ?? null
  } catch {
    return null // process gone
  }
}

/** Stops the unit's whole cgroup (supervisor and every engine service it spawned). */
export async function stopSystemdUnit(unit, { exec = run } = {}) {
  if (!unit) {
    return false
  }
  return (await exec('systemctl', ['--user', 'stop', unit])).ok
}
