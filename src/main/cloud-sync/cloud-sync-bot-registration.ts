// After a sync-down: registers the bots whose homes were restored under the bots root through
// Orca's own BotController, and reports every id or name clash for the user to decide.
import { randomUUID } from 'node:crypto'
import { lstat, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { BOT_NAME_MAX_LENGTH, BotNameSchema, type Bot } from '../../shared/bot-types'
import {
  BOT_GROUPS_MANIFEST_OWNER,
  BOT_HOME_FOLDER_PATTERN,
  type BotConflictResolution,
  type BotRegistrationConflict,
  type BotRegistrationSummary
} from '../../shared/cloud-sync/cloud-sync-bot-groups-schema'
import { BOT_JSON } from '../../shared/cloud-sync/cloud-sync-constants'
import { validateBotJson, validateBotOwner } from '../../shared/cloud-sync/cloud-sync-filters-pure'
import { compareCodePoints, isPlainObject } from '../../shared/cloud-sync/cloud-sync-python-json'
import type { BotController } from '../bots/bot-controller'
import { errorMessage, readRegularFile } from './cloud-sync-fsutil'

export type RestoredBotRegistrar = Pick<BotController, 'list' | 'registerRestored'>
type ExistingBot = Pick<Bot, 'id' | 'name' | 'folder'>

export type RestoredBotCandidate = {
  folder: string
  id: string
  name: string
  restored: Readonly<Record<string, unknown>>
}

export type RestoredBotClass =
  | { kind: 'ready' }
  | { kind: 'alreadyRegistered' }
  | { kind: 'conflict'; conflict: BotRegistrationConflict }
  | { kind: 'skipped'; reason: string }

export type RestoredBotScan = {
  candidates: RestoredBotCandidate[]
  skipped: { folder: string; reason: string }[]
}

const MAX_REASON_CHARS = 200

async function readCandidate(
  botsRoot: string,
  folder: string
): Promise<RestoredBotCandidate | { reason: string } | null> {
  const home = join(botsRoot, folder)
  const info = await lstat(home).catch(() => null)
  if (!info?.isDirectory()) {
    return null
  }
  let loaded
  try {
    loaded = await readRegularFile(join(home, BOT_JSON))
  } catch {
    return { reason: 'bot.json is unreadable' }
  }
  if (loaded === null) {
    return null
  }
  const rejected = validateBotJson(loaded.data)
  if (rejected !== null) {
    return { reason: `bot.json rejected: ${rejected}` }
  }
  const restored: unknown = JSON.parse(new TextDecoder().decode(loaded.data))
  if (!isPlainObject(restored) || typeof restored.id !== 'string') {
    return { reason: 'bot.json rejected: not a valid JSON object' }
  }
  if (!BOT_HOME_FOLDER_PATTERN.test(folder)) {
    return { reason: 'folder name is not a valid Orca bot home name' }
  }
  const name = BotNameSchema.safeParse(restored.name)
  if (!name.success) {
    return { reason: 'bot.json has an invalid bot name' }
  }
  return { folder, id: restored.id, name: name.data, restored }
}

/** Every restored home with a safe bot.json, in folder order; unsafe ones are skipped with a reason. */
export async function readRestoredBots(botsRoot: string): Promise<RestoredBotScan> {
  const scan: RestoredBotScan = { candidates: [], skipped: [] }
  const names = await readdir(botsRoot).catch(() => [])
  for (const folder of names.sort(compareCodePoints)) {
    if (folder === BOT_GROUPS_MANIFEST_OWNER) {
      continue
    }
    try {
      validateBotOwner(folder)
    } catch {
      continue
    }
    const read = await readCandidate(botsRoot, folder)
    if (read && 'reason' in read) {
      scan.skipped.push({ folder, reason: read.reason })
    } else if (read) {
      scan.candidates.push(read)
    }
  }
  return scan
}

/** Where a restored bot stands against the bots registered now. */
export function classifyRestoredBot(
  candidate: RestoredBotCandidate,
  existing: readonly ExistingBot[]
): RestoredBotClass {
  const folder = candidate.folder.toLowerCase()
  const sameId = existing.find((bot) => bot.id === candidate.id)
  if (sameId && sameId.folder.toLowerCase() === folder) {
    return { kind: 'alreadyRegistered' }
  }
  if (existing.some((bot) => bot.folder.toLowerCase() === folder)) {
    return { kind: 'skipped', reason: 'folder already belongs to another registered bot' }
  }
  const name = candidate.name.toLowerCase()
  const clash = sameId ?? existing.find((bot) => bot.name.toLowerCase() === name)
  if (!clash) {
    return { kind: 'ready' }
  }
  return {
    kind: 'conflict',
    conflict: {
      kind: sameId ? 'id_conflict' : 'name_conflict',
      folder: candidate.folder,
      incomingId: candidate.id,
      incomingName: candidate.name,
      existingBotId: clash.id,
      existingBotName: clash.name,
      existingFolder: clash.folder
    }
  }
}

/** Restored bots sorted into ready, already registered, conflicting and skipped. */
export async function scanRestoredBotCandidates(
  botsRoot: string,
  existingBots: readonly ExistingBot[]
): Promise<{
  ready: RestoredBotCandidate[]
  alreadyRegistered: string[]
  conflicts: BotRegistrationConflict[]
  skipped: { folder: string; reason: string }[]
}> {
  const { candidates, skipped } = await readRestoredBots(botsRoot)
  const ready: RestoredBotCandidate[] = []
  const alreadyRegistered: string[] = []
  const conflicts: BotRegistrationConflict[] = []
  for (const candidate of candidates) {
    const verdict = classifyRestoredBot(candidate, existingBots)
    if (verdict.kind === 'ready') {
      ready.push(candidate)
    } else if (verdict.kind === 'alreadyRegistered') {
      alreadyRegistered.push(candidate.id)
    } else if (verdict.kind === 'conflict') {
      conflicts.push(verdict.conflict)
    } else {
      skipped.push({ folder: candidate.folder, reason: verdict.reason })
    }
  }
  return { ready, alreadyRegistered, conflicts, skipped }
}

/** `base`, or `base 2`, `base 3`... whichever no item holds in any case, within the name limit. */
export function uniqueName(taken: readonly { name: string }[], base: string): string {
  const used = new Set(taken.map((entry) => entry.name.toLowerCase()))
  if (!used.has(base.toLowerCase())) {
    return base
  }
  for (let n = 2; ; n++) {
    const suffix = ` ${n}`
    const name = `${base.slice(0, BOT_NAME_MAX_LENGTH - suffix.length).trimEnd()}${suffix}`
    if (!used.has(name.toLowerCase())) {
      return name
    }
  }
}

function safeReason(error: unknown): string {
  return errorMessage(error).slice(0, MAX_REASON_CHARS)
}

/** Registers ready bots in folder order; a conflict stays in the summary unless resolved 'rename'.
 *  `resolutions` is keyed by restored folder. Safe to repeat. */
export async function registerRestoredBots(
  controller: RestoredBotRegistrar,
  botsRoot: string,
  options: { resolutions?: Record<string, BotConflictResolution> } = {}
): Promise<BotRegistrationSummary> {
  const { candidates, skipped } = await readRestoredBots(botsRoot)
  const summary: BotRegistrationSummary = {
    registered: [],
    alreadyRegistered: [],
    conflicts: [],
    skipped,
    idRemap: {}
  }
  for (const candidate of candidates) {
    const existing = controller.list()
    const verdict = classifyRestoredBot(candidate, existing)
    if (verdict.kind === 'alreadyRegistered') {
      summary.alreadyRegistered.push(candidate.id)
      continue
    }
    if (verdict.kind === 'skipped') {
      summary.skipped.push({ folder: candidate.folder, reason: verdict.reason })
      continue
    }
    const conflict = verdict.kind === 'conflict' ? verdict.conflict : null
    if (conflict && options.resolutions?.[candidate.folder] !== 'rename') {
      summary.conflicts.push(conflict)
      continue
    }
    const id = conflict?.kind === 'id_conflict' ? randomUUID() : candidate.id
    const name = conflict ? uniqueName(existing, candidate.name) : candidate.name
    try {
      const bot = await controller.registerRestored({
        folder: candidate.folder,
        id,
        name,
        restored: candidate.restored,
        ...(id !== candidate.id ? { previousId: candidate.id } : {})
      })
      summary.registered.push({ id: bot.id, name: bot.name, folder: bot.folder })
      if (id !== candidate.id) {
        summary.idRemap[candidate.id] = id
      }
    } catch (error) {
      summary.skipped.push({ folder: candidate.folder, reason: safeReason(error) })
    }
  }
  return summary
}
