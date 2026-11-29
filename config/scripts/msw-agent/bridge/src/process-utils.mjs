/**
 * Async, cross-platform process helpers (port owners, identity, liveness, tree
 * kill). Async on purpose: the ACP bridge runs these on the same event loop as
 * its JSON-RPC channel, so nothing here may block for seconds.
 */
import { execFile } from 'node:child_process'
import { createConnection } from 'node:net'

const CMD_TIMEOUT_MS = 8_000

function run(command, args) {
  return new Promise((resolve) => {
    execFile(
      command,
      args,
      { encoding: 'utf8', windowsHide: true, timeout: CMD_TIMEOUT_MS },
      (err, stdout) => resolve({ ok: !err, stdout: String(stdout ?? '') })
    )
  })
}

/**
 * PIDs listening on `port` in `netstat -ano` output (Windows). Listeners are
 * recognised by their wildcard foreign address, not the localized state word
 * ("LISTENING", "ABHÖREN", ...); IPv4 and IPv6 rows are both TCP.
 */
export function parseNetstatListeners(text, port) {
  const pids = new Set()
  for (const line of String(text).split(/\r?\n/)) {
    const cols = line.trim().split(/\s+/)
    if (cols.length !== 5 || cols[0].toUpperCase() !== 'TCP') {
      continue
    }
    const [, local, foreign, , pidText] = cols
    if (!local.endsWith(`:${port}`) || !/^(0\.0\.0\.0|\[::\]):0$/.test(foreign)) {
      continue
    }
    const pid = Number(pidText)
    if (Number.isInteger(pid) && pid > 0) {
      pids.add(pid)
    }
  }
  return [...pids]
}

export async function findPortOwnerPids(port) {
  if (process.platform === 'win32') {
    const { stdout } = await run('netstat', ['-ano'])
    return parseNetstatListeners(stdout, port)
  }
  const { stdout } = await run('lsof', ['-ti', `tcp:${port}`, '-sTCP:LISTEN'])
  return stdout
    .split(/\s+/)
    .map(Number)
    .filter((pid) => Number.isInteger(pid) && pid > 0)
}

export async function getProcessCommandLine(pid) {
  if (!Number.isInteger(pid) || pid <= 0) {
    return ''
  }
  const { stdout } =
    process.platform === 'win32'
      ? await run('powershell', [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}").CommandLine`
        ])
      : await run('ps', ['-p', String(pid), '-o', 'command='])
  return stdout.trim()
}

export function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) {
    return false
  }
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    return err.code === 'EPERM'
  }
}

/** True only when `pid` is alive AND its command line matches `pattern` (guards against pid reuse). */
export async function isProcessIdentity(pid, pattern) {
  if (!isPidAlive(pid)) {
    return false
  }
  return pattern.test(await getProcessCommandLine(pid))
}

export async function killProcessTree(pid) {
  if (!isPidAlive(pid)) {
    return
  }
  if (process.platform === 'win32') {
    await run('taskkill', ['/PID', String(pid), '/T', '/F'])
    return
  }
  try {
    process.kill(-pid, 'SIGKILL') // detached => own process group
  } catch {
    try {
      process.kill(pid, 'SIGKILL')
    } catch {}
  }
}

export function isPortOpen(port, host = '127.0.0.1') {
  return new Promise((resolve) => {
    const socket = createConnection({ port, host })
    const done = (open) => {
      socket.destroy()
      resolve(open)
    }
    socket.setTimeout(1_000, () => done(false))
    socket.once('connect', () => done(true))
    socket.once('error', () => done(false))
  })
}

/** True when a hub (28080) process command line belongs to this MSW install's scripts. */
export function isMswHubCommand(commandLine, install) {
  const cmd = String(commandLine || '').toLowerCase()
  return cmd.includes(install.scriptsDir.toLowerCase()) && /(ingress|static-server)\.mjs/.test(cmd)
}

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
