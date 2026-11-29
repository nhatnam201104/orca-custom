/**
 * Small state files shared by msw-engine clients and the supervisor, all under
 * ~/.msw-agent-v2/msw-orca. Writes are atomic (temp file + rename) so a reader
 * never sees a half-written file.
 */
import {
  closeSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeSync
} from 'node:fs'
import { dirname, join } from 'node:path'
import { bridgeStateDir, mswStateDir } from './msw-install.mjs'
import { SUPERVISOR_OWNER, SUPERVISOR_STATE_FILE } from './engine-supervisor-constants.mjs'

export const paths = Object.freeze({
  supervisorState: () => join(bridgeStateDir(), SUPERVISOR_STATE_FILE),
  startLock: () => join(bridgeStateDir(), 'start.lock'),
  stopRequest: () => join(bridgeStateDir(), 'stop.request'),
  runtimeRecord: () => join(mswStateDir(), 'runtime.json'),
  supervisorLog: () => join(mswStateDir(), 'logs', 'msw-orca-supervisor.log')
})

const UNREADABLE_LOCK_GRACE_MS = 30_000

function isOlderThan(file, ms) {
  try {
    return Date.now() - statSync(file).mtimeMs > ms
  } catch {
    return true
  }
}

export function writeJsonAtomic(file, value) {
  mkdirSync(dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.tmp`
  const fd = openSync(tmp, 'w')
  try {
    writeSync(fd, `${JSON.stringify(value, null, 2)}\n`)
  } finally {
    closeSync(fd)
  }
  renameSync(tmp, file)
}

export function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

/**
 * Try to take the exclusive start lock. The lock records its owner pid, so a
 * lock whose owner died is reclaimed at once instead of blocking every client.
 * `isOwnerAlive(pid)` decides liveness. Returns a handle, or null when a live
 * owner holds the lock:
 *   transferTo(pid) hand the lock to the spawned supervisor, so it stays held
 *                   while that supervisor boots even if this client is killed
 *   release()       drop the lock if it is still ours (or the supervisor's)
 */
export async function acquireStartLock({ isOwnerAlive }) {
  const file = paths.startLock()
  mkdirSync(dirname(file), { recursive: true })
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const fd = openSync(file, 'wx')
      try {
        writeSync(fd, JSON.stringify({ pid: process.pid, at: new Date().toISOString() }))
      } finally {
        closeSync(fd)
      }
      const owners = new Set([process.pid])
      return {
        transferTo(pid) {
          writeJsonAtomic(file, { pid, at: new Date().toISOString(), from: process.pid })
          owners.add(pid)
        },
        release: () => releaseStartLock(file, owners)
      }
    } catch (err) {
      if (err.code !== 'EEXIST') {
        throw err
      }
    }
    const owner = readJson(file)
    // An unreadable lock is being written right now, or was left half-written by a crash.
    if (!owner && !isOlderThan(file, UNREADABLE_LOCK_GRACE_MS)) {
      return null
    }
    if (owner && (await isOwnerAlive(owner.pid))) {
      return null
    }
    rmSync(file, { force: true }) // dead owner: reclaim once, then retry the exclusive create
  }
  return null
}

function releaseStartLock(file, owners) {
  if (owners.has(readJson(file)?.pid)) {
    rmSync(file, { force: true })
  }
}

/** Supervisor side of the handover: drop the start lock once it is held by `pid`. */
export function releaseStartLockHeldBy(pid) {
  if (readJson(paths.startLock())?.pid === pid) {
    rmSync(paths.startLock(), { force: true })
  }
}

/** Remove runtime.json only when it is ours, so the desktop app never kills a reused pid. */
export function clearOwnRuntimeRecord(pid) {
  const record = readJson(paths.runtimeRecord())
  if (record?.owner === SUPERVISOR_OWNER && record.pid === pid) {
    rmSync(paths.runtimeRecord(), { force: true })
  }
}
