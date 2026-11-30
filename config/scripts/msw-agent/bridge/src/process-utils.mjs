/**
 * Async, cross-platform process helpers (port owners, identity, liveness, tree
 * kill). Async on purpose: the ACP bridge runs these on the same event loop as
 * its JSON-RPC channel, so nothing here may block for seconds.
 *
 * Every helper takes optional `{ platform, exec, ... }` so each OS branch can be
 * tested from any host. Windows keeps its original commands (netstat, PowerShell,
 * taskkill); Linux/macOS use ss/lsof, /proc or ps, and signals.
 */
import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { createConnection } from 'node:net'

const CMD_TIMEOUT_MS = 8_000
const TERM_GRACE_MS = 3_000
const KILL_POLL_MS = 100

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

/**
 * PIDs listening on `port` in `ss -H -ltnp` output (Linux), e.g.
 * `LISTEN 0 511 127.0.0.1:28080 0.0.0.0:* users:(("node",pid=1234,fd=19))`.
 * Rows of other users' sockets carry no `users:` column and yield nothing.
 */
export function parseSsListeners(text, port) {
  const pids = new Set()
  for (const line of String(text).split(/\r?\n/)) {
    const cols = line.trim().split(/\s+/)
    if (cols.length < 5 || !cols[3].endsWith(`:${port}`)) {
      continue
    }
    for (const [, pidText] of line.matchAll(/pid=(\d+)/g)) {
      const pid = Number(pidText)
      if (pid > 0) {
        pids.add(pid)
      }
    }
  }
  return [...pids]
}

function parsePidList(text) {
  return String(text)
    .split(/\s+/)
    .map(Number)
    .filter((pid) => Number.isInteger(pid) && pid > 0)
}

export async function findPortOwnerPids(port, { platform = process.platform, exec = run } = {}) {
  if (platform === 'win32') {
    const { stdout } = await exec('netstat', ['-ano'])
    return parseNetstatListeners(stdout, port)
  }
  if (platform === 'linux') {
    // ss ships with iproute2 (present on Ubuntu by default); lsof is the fallback.
    const ss = await exec('ss', ['-H', '-ltnp'])
    if (ss.ok) {
      const pids = parseSsListeners(ss.stdout, port)
      if (pids.length > 0) {
        return pids
      }
    }
  }
  const { stdout } = await exec('lsof', ['-ti', `tcp:${port}`, '-sTCP:LISTEN'])
  return parsePidList(stdout)
}

/** `/proc/<pid>/cmdline` is NUL-separated; join it the way `ps` prints it. */
export function parseProcCmdline(raw) {
  return String(raw).split('\0').filter(Boolean).join(' ')
}

export async function getProcessCommandLine(
  pid,
  { platform = process.platform, exec = run, readProc = (file) => readFile(file, 'utf8') } = {}
) {
  if (!Number.isInteger(pid) || pid <= 0) {
    return ''
  }
  if (platform === 'win32') {
    const { stdout } = await exec('powershell', [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}").CommandLine`
    ])
    return stdout.trim()
  }
  if (platform === 'linux') {
    try {
      const line = parseProcCmdline(await readProc(`/proc/${pid}/cmdline`))
      if (line) {
        return line // exact: not width-limited like ps, keeps paths with spaces intact
      }
    } catch {} // gone, or not readable: ask ps below
  }
  const { stdout } = await exec('ps', ['-p', String(pid), '-o', 'command='])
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
export async function isProcessIdentity(pid, pattern, deps = {}) {
  const alive = deps.isAlive ?? isPidAlive
  if (!alive(pid)) {
    return false
  }
  return pattern.test(await getProcessCommandLine(pid, deps))
}

/** Rows of `ps -e -o pid=,ppid=,pgid=` as { pid, ppid, pgid }. */
export function parseProcessTable(text) {
  const rows = []
  for (const line of String(text).split(/\r?\n/)) {
    const [pid, ppid, pgid] = line.trim().split(/\s+/).map(Number)
    if ([pid, ppid, pgid].every((n) => Number.isInteger(n) && n >= 0) && pid > 0) {
      rows.push({ pid, ppid, pgid })
    }
  }
  return rows
}

/** `pid` and everything below it in the parent/child tree of `table`, parents first. */
export function processTreeOf(table, pid) {
  const byParent = new Map()
  for (const row of table) {
    byParent.set(row.ppid, [...(byParent.get(row.ppid) ?? []), row])
  }
  const tree = []
  const seen = new Set([pid])
  const queue = [pid]
  while (queue.length > 0) {
    const current = queue.shift()
    tree.push(current)
    for (const child of byParent.get(current) ?? []) {
      if (!seen.has(child.pid)) {
        seen.add(child.pid)
        queue.push(child.pid)
      }
    }
  }
  return tree
}

function signal(kill, target, sig) {
  try {
    kill(target, sig)
  } catch {} // already gone, or not ours to signal
}

/**
 * Stop `pid` and its descendants. Windows: `taskkill /T /F`. POSIX: SIGTERM to
 * the whole tree (and to the process group when `pid` leads one, which the
 * detached supervisor does), a short grace period, then SIGKILL for survivors.
 */
export async function killProcessTree(
  pid,
  {
    platform = process.platform,
    exec = run,
    kill = process.kill.bind(process),
    isAlive = isPidAlive,
    pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    graceMs = TERM_GRACE_MS
  } = {}
) {
  if (!isAlive(pid)) {
    return
  }
  if (platform === 'win32') {
    await exec('taskkill', ['/PID', String(pid), '/T', '/F'])
    return
  }
  if (pid === process.pid || pid === 1) {
    return
  }
  const table = parseProcessTable((await exec('ps', ['-e', '-o', 'pid=,ppid=,pgid='])).stdout)
  const pids = processTreeOf(table, pid).filter((p) => p !== process.pid && p !== 1)
  // Only a group this tree leads: never the caller's own group.
  const groups = new Set(
    table.filter((row) => pids.includes(row.pid) && row.pgid === row.pid).map((row) => row.pgid)
  )
  const send = (sig) => {
    for (const group of groups) {
      signal(kill, -group, sig)
    }
    for (const target of pids) {
      signal(kill, target, sig)
    }
  }
  send('SIGTERM')
  for (let waited = 0; waited < graceMs && pids.some(isAlive); waited += KILL_POLL_MS) {
    await pause(KILL_POLL_MS)
  }
  if (pids.some(isAlive)) {
    send('SIGKILL')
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
