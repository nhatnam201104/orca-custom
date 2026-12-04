// Bot groups travel as one clean manifest in the bot scope (`_orca-sync/memory/bot-groups.json`),
// which the Python client syncs as an ordinary bot memory file, and come back through Orca's own
// group runtime on fresh member sessions.
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import type { Bot } from '../../shared/bot-types'
import type { BotGroup } from '../../shared/bots/bot-group'
import { botFolderName } from '../../shared/bots/bot-folder-name'
import {
  BOT_GROUPS_MANIFEST_OWNER,
  BOT_GROUPS_MANIFEST_PATH,
  BOT_GROUPS_MANIFEST_VERSION,
  BOT_HOME_FOLDER_PATTERN,
  validateBotGroupsManifest,
  type BotGroupConflict,
  type BotGroupConflictResolution,
  type BotGroupRestoreSummary,
  type BotGroupsManifest,
  type BotGroupsManifestEntry
} from '../../shared/cloud-sync/cloud-sync-bot-groups-schema'
import { compareCodePoints, pythonJsonDumps } from '../../shared/cloud-sync/cloud-sync-python-json'
import type { RestoreBotGroupInput } from '../bots/bot-group-restore'
import { uniqueName } from './cloud-sync-bot-registration'
import { errorMessage, readRegularFile, writePrivateFile } from './cloud-sync-fsutil'

/** What group restore needs of Orca's BotGroupRuntime. */
export type BotGroupsHost = {
  readonly store: { list(): BotGroup[] }
  readonly runtime: { readonly bots: { list(): Bot[] } }
  readonly restore: (input: RestoreBotGroupInput) => Promise<BotGroup>
}

const MAX_REASON_CHARS = 200

export function botGroupsManifestFile(botsRoot: string): string {
  return join(botsRoot, BOT_GROUPS_MANIFEST_OWNER, ...BOT_GROUPS_MANIFEST_PATH.split('/'))
}

function byNameThenId(a: BotGroupsManifestEntry, b: BotGroupsManifestEntry): number {
  return (
    compareCodePoints(a.name.toLowerCase(), b.name.toLowerCase()) || compareCodePoints(a.id, b.id)
  )
}

/** Only id, name, folder, local member bot ids and reply mode; a group with no local member is left out. */
export function buildBotGroupsManifest(groups: readonly BotGroup[]): BotGroupsManifest {
  const entries = groups.flatMap((group): BotGroupsManifestEntry[] => {
    const memberBotIds = [...new Set(group.members.map((member) => member.botId))]
    if (memberBotIds.length === 0) {
      return []
    }
    const { replyMode } = group
    return [
      {
        id: group.id,
        name: group.name,
        // A home that is not a plain slug (an older record) travels as the one Orca would name it.
        folder: BOT_HOME_FOLDER_PATTERN.test(group.folder)
          ? group.folder
          : `group-${botFolderName(group.name)}`,
        memberBotIds,
        replyMode:
          replyMode.kind === 'bot'
            ? { kind: 'bot', botId: replyMode.botId }
            : { kind: replyMode.kind }
      }
    ]
  })
  return { version: BOT_GROUPS_MANIFEST_VERSION, groups: entries.sort(byNameThenId) }
}

export function renderBotGroupsManifest(manifest: BotGroupsManifest): Uint8Array {
  return new TextEncoder().encode(`${pythonJsonDumps(manifest, { indent: 2 })}\n`)
}

/** Writes the manifest only when its bytes change; true when written. With no groups and no
 *  manifest yet, nothing is written. */
export async function writeBotGroupsManifestFile(
  botsRoot: string,
  groups: readonly BotGroup[]
): Promise<boolean> {
  const path = botGroupsManifestFile(botsRoot)
  const current = await readRegularFile(path)
  const manifest = buildBotGroupsManifest(groups)
  if (manifest.groups.length === 0 && current === null) {
    return false
  }
  const bytes = renderBotGroupsManifest(manifest)
  if (current !== null && Buffer.from(bytes).equals(current.data)) {
    return false
  }
  await writePrivateFile(path, bytes)
  return true
}

/** Null when there is no manifest; a reason (never values) when it is unsafe or malformed. */
export async function readBotGroupsManifestFile(
  botsRoot: string
): Promise<{ ok: true; manifest: BotGroupsManifest } | { ok: false; reason: string } | null> {
  let loaded
  try {
    loaded = await readRegularFile(botGroupsManifestFile(botsRoot))
  } catch {
    return { ok: false, reason: 'bot-groups.json is unreadable' }
  }
  return loaded === null ? null : validateBotGroupsManifest(loaded.data)
}

/** A stable stand-in id for a renamed group, so repeating the same rename finds the first one. */
export function renamedGroupId(incomingId: string): string {
  const hex = createHash('sha256').update(`orca-sync:bot-group-rename:${incomingId}`).digest('hex')
  const variant = ((Number.parseInt(hex[16], 16) & 0x3) | 0x8).toString(16)
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}

function remapEntry(
  entry: BotGroupsManifestEntry,
  idRemap: Readonly<Record<string, string>>
): BotGroupsManifestEntry {
  const remap = (id: string) => idRemap[id] ?? id
  const { replyMode } = entry
  return {
    ...entry,
    memberBotIds: entry.memberBotIds.map(remap),
    replyMode: replyMode.kind === 'bot' ? { kind: 'bot', botId: remap(replyMode.botId) } : replyMode
  }
}

function sameMembers(group: BotGroup, memberBotIds: readonly string[]): boolean {
  const have = new Set(group.members.map((member) => member.botId))
  return have.size === memberBotIds.length && memberBotIds.every((id) => have.has(id))
}

type GroupVerdict =
  | { kind: 'alreadyRegistered'; id: string }
  | { kind: 'conflict'; conflict: BotGroupConflict }
  | { kind: 'ready' }

/** A group with this id and these members is already here (a local rename keeps it the same group). */
function classifyGroup(entry: BotGroupsManifestEntry, existing: readonly BotGroup[]): GroupVerdict {
  for (const id of [entry.id, renamedGroupId(entry.id)]) {
    const match = existing.find((group) => group.id === id)
    if (match && sameMembers(match, entry.memberBotIds)) {
      return { kind: 'alreadyRegistered', id }
    }
  }
  const name = entry.name.toLowerCase()
  const clash =
    existing.find((group) => group.id === entry.id) ??
    existing.find((group) => group.name.toLowerCase() === name)
  if (!clash) {
    return { kind: 'ready' }
  }
  return {
    kind: 'conflict',
    conflict: {
      kind: clash.id === entry.id ? 'id_conflict' : 'name_conflict',
      incomingId: entry.id,
      incomingName: entry.name,
      existingGroupId: clash.id,
      existingGroupName: clash.name
    }
  }
}

function emptySummary(): BotGroupRestoreSummary {
  return { restored: [], alreadyRegistered: [], conflicts: [], skipped: [] }
}

/** Recreates the manifest's groups whose member bots are all registered here. A conflict stays in
 *  the summary unless `resolutions[incomingId]` is 'rename'. Safe to repeat. */
export async function restoreBotGroupsFromManifest(
  groups: BotGroupsHost,
  botsRoot: string,
  options: {
    idRemap?: Readonly<Record<string, string>>
    resolutions?: Readonly<Record<string, BotGroupConflictResolution>>
  } = {}
): Promise<BotGroupRestoreSummary> {
  const summary = emptySummary()
  const read = await readBotGroupsManifestFile(botsRoot)
  if (read === null) {
    return summary
  }
  if (!read.ok) {
    summary.skipped.push({ name: 'bot-groups.json', reason: read.reason })
    return summary
  }
  for (const raw of read.manifest.groups) {
    const entry = remapEntry(raw, options.idRemap ?? {})
    const existing = groups.store.list()
    const verdict = classifyGroup(entry, existing)
    if (verdict.kind === 'alreadyRegistered') {
      summary.alreadyRegistered.push(verdict.id)
      continue
    }
    const conflict = verdict.kind === 'conflict' ? verdict.conflict : null
    if (conflict && options.resolutions?.[entry.id] !== 'rename') {
      summary.conflicts.push(conflict)
      continue
    }
    const localBots = new Set(
      groups.runtime.bots
        .list()
        .filter((bot) => bot.hostId === 'local')
        .map((bot) => bot.id)
    )
    const missing = entry.memberBotIds.filter((id) => !localBots.has(id))
    if (missing.length > 0) {
      summary.skipped.push({ name: entry.name, reason: `missing bot(s): ${missing.join(', ')}` })
      continue
    }
    const input = {
      ...entry,
      id: conflict?.kind === 'id_conflict' ? renamedGroupId(entry.id) : entry.id,
      name: conflict ? uniqueName(existing, entry.name) : entry.name
    }
    try {
      const group = await groups.restore(input)
      summary.restored.push({ id: group.id, name: group.name, folder: group.folder })
    } catch (error) {
      summary.skipped.push({
        name: entry.name,
        reason: errorMessage(error).slice(0, MAX_REASON_CHARS)
      })
    }
  }
  return summary
}
