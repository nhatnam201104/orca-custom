// `<configDir>/state.json`, readable by Python `orca_sync.state`; Orca adds `last_*` status keys.
import { readFile, realpath } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { STATE_FILE } from '../../shared/cloud-sync/cloud-sync-constants'
import { isPlainObject, pythonJsonDumps } from '../../shared/cloud-sync/cloud-sync-python-json'
import { utcNowIso } from '../../shared/cloud-sync/cloud-sync-time'
import {
  StateError,
  type CloudSyncState,
  type SyncCounts
} from '../../shared/cloud-sync/cloud-sync-types'
import { errorCode, writePrivateFile } from './cloud-sync-fsutil'

export const DEFAULT_STATE: CloudSyncState = {
  paused: false,
  paused_at: null,
  paused_reason: null,
  adopted_homes: {}
}

const stringOrNull = (value: unknown): string | null => (typeof value === 'string' ? value : null)

function countsOrNull(value: unknown): SyncCounts | null {
  if (!isPlainObject(value)) {
    return null
  }
  return Object.fromEntries(
    Object.entries(value).filter((entry): entry is [string, number] => typeof entry[1] === 'number')
  )
}

function parseState(raw: Record<string, unknown>): CloudSyncState {
  const homes = raw.adopted_homes
  return {
    paused: raw.paused === true,
    paused_at: stringOrNull(raw.paused_at),
    paused_reason: stringOrNull(raw.paused_reason),
    adopted_homes: isPlainObject(homes)
      ? Object.fromEntries(
          Object.entries(homes).filter(
            (entry): entry is [string, string] => typeof entry[1] === 'string'
          )
        )
      : {},
    last_sync_at: stringOrNull(raw.last_sync_at),
    last_sync_action: stringOrNull(raw.last_sync_action),
    last_sync_counts: countsOrNull(raw.last_sync_counts),
    last_error: stringOrNull(raw.last_error)
  }
}

export async function loadState(configDir: string): Promise<CloudSyncState> {
  const path = join(configDir, STATE_FILE)
  let raw: unknown
  try {
    raw = JSON.parse(await readFile(path, 'utf8'))
  } catch (error) {
    if (errorCode(error) === 'ENOENT') {
      return DEFAULT_STATE
    }
    throw new StateError(`state file is unreadable or not valid JSON: ${path}`)
  }
  if (!isPlainObject(raw)) {
    throw new StateError(`state file must contain a JSON object: ${path}`)
  }
  return parseState(raw)
}

export async function saveState(configDir: string, state: CloudSyncState): Promise<void> {
  const payload = `${pythonJsonDumps(state, { indent: 2 })}\n`
  await writePrivateFile(join(configDir, STATE_FILE), Buffer.from(payload, 'utf8'))
}

export async function ensureNotPaused(configDir: string): Promise<void> {
  const state = await loadState(configDir)
  if (state.paused) {
    const reason = state.paused_reason ? ` (${state.paused_reason})` : ''
    throw new StateError(`sync is paused since ${state.paused_at}${reason}; resume sync first`)
  }
}

async function updateState(
  configDir: string,
  change: (state: CloudSyncState) => CloudSyncState
): Promise<CloudSyncState> {
  const next = change(await loadState(configDir))
  await saveState(configDir, next)
  return next
}

export function pauseSync(
  configDir: string,
  reason: string | null = null
): Promise<CloudSyncState> {
  return updateState(configDir, (state) => ({
    ...state,
    paused: true,
    paused_at: utcNowIso(),
    paused_reason: reason
  }))
}

export function resumeSync(configDir: string): Promise<CloudSyncState> {
  return updateState(configDir, (state) => ({
    ...state,
    paused: false,
    paused_at: null,
    paused_reason: null
  }))
}

export type SyncOutcome = {
  readonly action: string
  readonly counts?: SyncCounts | null
  readonly error?: string | null
}

export function recordSyncOutcome(
  configDir: string,
  outcome: SyncOutcome
): Promise<CloudSyncState> {
  return updateState(configDir, (state) => ({
    ...state,
    last_sync_at: utcNowIso(),
    last_sync_action: outcome.action,
    last_sync_counts: outcome.counts ?? null,
    last_error: outcome.error ?? null
  }))
}

async function homeKey(home: string): Promise<string> {
  try {
    return await realpath(home)
  } catch {
    return resolve(home)
  }
}

export async function isAdopted(configDir: string, home: string): Promise<boolean> {
  return (await homeKey(home)) in (await loadState(configDir)).adopted_homes
}

export async function markAdopted(configDir: string, home: string): Promise<CloudSyncState> {
  const key = await homeKey(home)
  return updateState(configDir, (state) => ({
    ...state,
    adopted_homes: { ...state.adopted_homes, [key]: utcNowIso() }
  }))
}
