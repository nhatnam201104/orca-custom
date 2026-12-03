/**
 * Attach to, start, stop and inspect the shared MSW engine on port 28080.
 * Orca-facing code (the ACP bridge) only needs `ensureEngine()`; it never
 * writes to stdout, so it is safe inside a JSON-RPC-over-stdio process.
 */
import { spawn } from 'node:child_process'
import { appendFileSync, mkdirSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { buildEngineEnv, hasLoginToken, resolveMswInstall } from './msw-install.mjs'
import { EngineState, probeEngine } from './engine-client.mjs'
import { SUPERVISOR_COMMAND_PATTERN, engineReadyTimeoutMs } from './engine-supervisor-constants.mjs'
import {
  findPortOwnerPids,
  isPidAlive,
  isProcessIdentity,
  killProcessTree,
  sleep
} from './process-utils.mjs'
import { stopLeftoverEngine } from './engine-teardown.mjs'
import {
  isSystemdUserAvailable,
  launchSupervisorViaSystemd,
  stopSystemdUnit,
  systemdUnitOfPid
} from './engine-systemd.mjs'
import {
  acquireStartLock,
  clearOwnRuntimeRecord,
  paths,
  readJson,
  writeJsonAtomic
} from './state-files.mjs'

const SRC_DIR = import.meta.dirname
const SUPERVISOR_SCRIPT = join(SRC_DIR, 'engine-supervisor.mjs')
const LAUNCHER_SCRIPT = join(SRC_DIR, 'engine-launcher.mjs')
const POLL_INTERVAL_MS = 1_000
// Cold start: poll fast while our own just-spawned supervisor has not opened the port yet.
const FAST_POLL_INTERVAL_MS = 250
const FAST_POLL_WINDOW_MS = 10_000
const AUTH_FAILURE_LIMIT = 5 // consecutive 401s (~5 s) before blaming the key, not a mid-boot key rotation
const UNHEALTHY_LIMIT = 5
const PROGRESS_INTERVAL_MS = 30_000
const PROGRESS_LOG_CHARS = 120
const GRACEFUL_STOP_TIMEOUT_MS = 20_000
const LOG_ROTATE_BYTES = 5 * 1024 * 1024
// oxlint-disable-next-line eslint/no-control-regex -- matching the ESC byte of ANSI sequences is the point
const ANSI_RE = /\x1b\[[0-9;?]*[ -/]*[@-~]/g

const verifiedSupervisors = new Set() // pids whose command line was checked; a live pid cannot be reused

/** Supervisor state, only if its pid is alive AND is really our supervisor (pids get reused). */
export async function readSupervisorState() {
  const state = readJson(paths.supervisorState())
  if (!state || !isPidAlive(state.pid)) {
    return null
  }
  if (verifiedSupervisors.has(state.pid)) {
    return state
  }
  if (!(await isProcessIdentity(state.pid, SUPERVISOR_COMMAND_PATTERN))) {
    return null
  }
  verifiedSupervisors.add(state.pid)
  return state
}

function rotateLog(file) {
  try {
    if (statSync(file).size > LOG_ROTATE_BYTES) {
      renameSync(file, `${file}.1`)
    }
  } catch {}
}

function logSize(file) {
  try {
    return statSync(file).size
  } catch {
    return 0
  }
}

/**
 * Start the supervisor outside this process's tree. Linux with a user systemd
 * uses a transient service (escapes orca-provider-exec's subreaper, see
 * engine-systemd.mjs); everything else, and any systemd failure, uses the
 * double-fork in engine-launcher.mjs. Resolves { pid, logOffset }.
 */
export async function spawnSupervisor(install, systemd = defaultSystemd) {
  if (!install.nodeExe) {
    throw new Error(
      `MSW Agent ${install.version} has no bundled Node.js runtime; cannot start the engine.`
    )
  }
  const logFile = paths.supervisorLog()
  mkdirSync(dirname(logFile), { recursive: true })
  rotateLog(logFile)
  const logOffset = logSize(logFile)
  const env = buildEngineEnv(install, process.env)
  if (await systemd.isAvailable()) {
    try {
      const { pid } = await systemd.launch({
        nodeExe: install.nodeExe,
        supervisorScript: SUPERVISOR_SCRIPT,
        logFile,
        env
      })
      return { pid, logOffset }
    } catch (err) {
      appendFileSync(logFile, `[msw-orca] systemd launch failed, using fallback: ${err.message}\n`)
    }
  }
  return spawnViaLauncher(install, logFile, logOffset, env)
}

const defaultSystemd = {
  isAvailable: () => isSystemdUserAvailable(),
  launch: (opts) => launchSupervisorViaSystemd(opts)
}

function spawnViaLauncher(install, logFile, logOffset, env) {
  return new Promise((resolve, reject) => {
    const launcher = spawn(install.nodeExe, [LAUNCHER_SCRIPT, SUPERVISOR_SCRIPT, logFile], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env
    })
    let out = ''
    let err = ''
    launcher.stdout.on('data', (chunk) => (out += chunk))
    launcher.stderr.on('data', (chunk) => (err += chunk))
    launcher.once('error', (e) =>
      reject(new Error(`Could not start the MSW engine launcher: ${e.message}`))
    )
    launcher.once('close', (code) => {
      const pid = Number(/"pid"\s*:\s*(\d+)/.exec(out)?.[1])
      if (code === 0 && Number.isInteger(pid) && pid > 0) {
        resolve({ pid, logOffset })
      } else {
        reject(
          new Error(
            `Could not start the MSW engine supervisor (launcher exit ${code}): ${err.trim() || out.trim()}`
          )
        )
      }
    })
  })
}

/** Supervisor log written since `offset`, without ANSI colour codes. */
function logSince(offset, maxLines = 15) {
  try {
    const text = readFileSync(paths.supervisorLog())
      .subarray(offset)
      .toString('utf8')
      .replace(ANSI_RE, '')
    return text
      .trimEnd()
      .split(/\r?\n/)
      .filter((l) => l.trim())
      .slice(-maxLines)
      .join('\n')
  } catch {
    return ''
  }
}

/** Last non-empty supervisor log line written since `offset`, shortened for a progress message. */
function lastLogLine(offset) {
  const line = logSince(offset, 1)
  return line.length > PROGRESS_LOG_CHARS ? `${line.slice(0, PROGRESS_LOG_CHARS)}…` : line
}

/** Start message; names the Python download when this install bundles no Python. */
function startingMessage(install) {
  const base = `Starting MSW ${install.version} engine (headless)…`
  return install.pythonRuntimeDir === null
    ? `${base} The first run downloads Python through uv and can take several minutes.`
    : base
}

const authFailedError = () =>
  new Error(
    'The MSW engine rejected the local session key (~/.msw-agent-v2/agent-canvas/api-key.txt). Restart the engine so both use the same key.'
  )

const defaultDeps = {
  resolveInstall: () => resolveMswInstall(),
  loggedIn: () => hasLoginToken(),
  probe: () => probeEngine(),
  readSupervisor: readSupervisorState,
  acquireLock: () => acquireStartLock({ isOwnerAlive: async (pid) => isPidAlive(pid) }),
  spawnSupervisor,
  isAlive: isPidAlive,
  sleep,
  now: () => Date.now()
}

/**
 * Make sure a healthy MSW engine is serving on 28080, starting one headless
 * when nobody else is. Every poll re-evaluates who is starting the engine, so
 * a starter that died (bridge killed, supervisor crashed) is taken over
 * instead of waited on. Resolves to { attached, started, loggedIn, mswVersion }.
 */
export async function ensureEngine({
  timeoutMs = engineReadyTimeoutMs(),
  onStatus = () => {},
  deps: overrides = {}
} = {}) {
  const deps = { ...defaultDeps, ...overrides }
  const install = deps.resolveInstall()
  const warnings = install.warnings ?? []
  const base = {
    loggedIn: deps.loggedIn(),
    mswVersion: install.version,
    ...(warnings.length > 0 ? { warnings: [...warnings] } : {}) // absent when clean: result shape unchanged
  }
  const deadline = deps.now() + timeoutMs
  let ours = null // { pid, logOffset } of the supervisor this call started
  let startedAtMs = 0
  let lock = null // start lock; handed to our supervisor once spawned
  let authFailures = 0
  let unhealthy = 0
  let announced = ''
  let lastProgressAt = deps.now()
  const say = (msg) => msg !== announced && onStatus((announced = msg))

  try {
    for (;;) {
      const probe = await deps.probe()
      if (probe.state === EngineState.HEALTHY) {
        if (!ours) {
          // A live supervisor still booting (e.g. pinning the gateway) is not ready to serve chats.
          if ((await deps.readSupervisor())?.phase !== 'starting') {
            return { ...base, attached: true, started: false }
          }
        } else if ((await deps.readSupervisor())?.phase === 'running') {
          // Ours: also waited for the gateway pin, which the supervisor marks with phase "running".
          return { ...base, attached: false, started: true }
        }
      }
      authFailures = probe.state === EngineState.AUTH_FAILED ? authFailures + 1 : 0
      unhealthy = probe.state === EngineState.UNHEALTHY ? unhealthy + 1 : 0
      if (authFailures >= AUTH_FAILURE_LIMIT) {
        throw authFailedError()
      }
      if (unhealthy >= UNHEALTHY_LIMIT) {
        throw new Error(
          `Port 28080 answers but is not a healthy MSW engine (${probe.status ?? probe.error}). Close whatever holds it and retry.`
        )
      }
      if (ours && !deps.isAlive(ours.pid)) {
        const tail = logSince(ours.logOffset)
        throw new Error(`The MSW engine exited while starting.${tail ? `\n${tail}` : ''}`)
      }
      if (deps.now() >= deadline) {
        const tail = ours ? logSince(ours.logOffset) : ''
        throw new Error(
          `MSW engine did not become ready within ${Math.round(timeoutMs / 1000)} s (${probe.state}).${tail ? `\n${tail}` : ''}`
        )
      }
      if (!ours && probe.state === EngineState.DOWN && !(await deps.readSupervisor())) {
        lock = await deps.acquireLock()
        // Re-check under the lock: the previous holder may have finished just before releasing it.
        if (
          lock &&
          (await deps.probe()).state === EngineState.DOWN &&
          !(await deps.readSupervisor())
        ) {
          say(startingMessage(install))
          ours = await deps.spawnSupervisor(install)
          startedAtMs = lastProgressAt = deps.now()
          lock.transferTo(ours.pid)
          continue
        }
        lock?.release()
        lock = null
      }
      if (!ours) {
        say('Waiting for the MSW engine another client is starting…')
      } else if (deps.now() - lastProgressAt >= PROGRESS_INTERVAL_MS) {
        lastProgressAt = deps.now()
        const elapsed = Math.round((timeoutMs - (deadline - lastProgressAt)) / 1000)
        const last = lastLogLine(ours.logOffset)
        say(`Still starting the MSW engine (${elapsed} s)…${last ? ` ${last}` : ''}`)
      }
      const isColdStart =
        ours !== null &&
        (probe.state === EngineState.DOWN ||
          probe.state === EngineState.STARTING ||
          probe.state === EngineState.HEALTHY) &&
        deps.now() - startedAtMs < FAST_POLL_WINDOW_MS
      await deps.sleep(isColdStart ? FAST_POLL_INTERVAL_MS : POLL_INTERVAL_MS)
    }
  } finally {
    lock?.release()
  }
}

export async function engineStatus() {
  const install = resolveMswInstall()
  const probe = await probeEngine()
  const supervisor = await readSupervisorState()
  return {
    mswVersion: install.version,
    warnings: [...install.warnings],
    pythonRuntime: install.pythonRuntimeDir ?? 'uv (downloads Python on the first start)',
    engine: probe.state,
    httpStatus: probe.status,
    managedByOrcaBridge: Boolean(supervisor),
    supervisor,
    loggedIn: hasLoginToken(),
    hubOwnerPids: await findPortOwnerPids(28080),
    log: paths.supervisorLog()
  }
}

async function waitForExit(pid, timeoutMs) {
  const deadline = Date.now() + timeoutMs
  while (isPidAlive(pid) && Date.now() < deadline) {
    await sleep(250)
  }
  return !isPidAlive(pid)
}

/**
 * Stop the engine this bridge started: ask the supervisor to run MSW's own
 * shutdown, force-kill only if it does not exit in time. An engine owned by
 * the desktop app or an IDE extension is left alone unless `force` is set.
 */
export async function stopEngine({ force = false } = {}) {
  const install = resolveMswInstall()
  const supervisor = await readSupervisorState()
  if (!supervisor && !force) {
    const probe = await probeEngine()
    return probe.state === EngineState.DOWN
      ? { stopped: false, reason: 'not running' }
      : {
          stopped: false,
          reason:
            'engine is owned by another MSW client (desktop app / IDE); use --force to stop it anyway'
        }
  }
  let graceful = null
  if (supervisor) {
    const unit = await systemdUnitOfPid(supervisor.pid)
    writeJsonAtomic(paths.stopRequest(), { pid: supervisor.pid, at: new Date().toISOString() })
    graceful = await waitForExit(supervisor.pid, GRACEFUL_STOP_TIMEOUT_MS)
    if (!graceful) {
      await killProcessTree(supervisor.pid)
    }
    await stopSystemdUnit(unit) // reaps anything left in the service's cgroup
    clearOwnRuntimeRecord(supervisor.pid)
  }
  const leftovers = await stopLeftoverEngine({ install })
  rmSync(paths.stopRequest(), { force: true })
  if (supervisor && readJson(paths.supervisorState())?.pid === supervisor.pid) {
    rmSync(paths.supervisorState(), { force: true })
  }
  const probe = await probeEngine()
  return {
    stopped: probe.state === EngineState.DOWN,
    supervisorPid: supervisor?.pid ?? null,
    graceful,
    ...leftovers
  }
}

export const supervisorLogPath = () => paths.supervisorLog()
