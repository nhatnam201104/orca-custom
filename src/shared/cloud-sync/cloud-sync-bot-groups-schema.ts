// The synced bot-groups manifest (`bot/_orca-sync/memory/bot-groups.json`) and the post-restore
// registration results the UI asks the user about. Only what recreates a group travels: never its
// sessions, threads, chat history or paired-computer members.
import * as z from 'zod'
import { BotNameSchema } from '../bot-types'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { BOT_JSON_SENSITIVE_KEY_PATTERNS } from './cloud-sync-constants'
import { compareCodePoints, isPlainObject, pythonRepr } from './cloud-sync-python-json'

export const BOT_GROUPS_MANIFEST_OWNER = '_orca-sync'
export const BOT_GROUPS_MANIFEST_PATH = 'memory/bot-groups.json'
export const BOT_GROUPS_MANIFEST_VERSION = 1

/** A bot or group home's folder name, as Orca reserves it: one lowercase slug segment. */
export const BOT_HOME_FOLDER_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const FOLDER_MAX_LENGTH = 80

const MANIFEST_KEYS: ReadonlySet<string> = new Set(['groups', 'version'])
const ENTRY_KEYS: ReadonlySet<string> = new Set([
  'folder',
  'id',
  'memberBotIds',
  'name',
  'replyMode'
])
const REPLY_MODE_KEYS: ReadonlySet<string> = new Set(['botId', 'kind'])

export const BotGroupsManifestReplyModeSchema = lazyZodSchema(() =>
  z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('bot'), botId: z.string().min(1) }),
    z.strictObject({ kind: z.literal('all') }),
    z.strictObject({ kind: z.literal('mentions') })
  ])
)

export const BotGroupsManifestEntrySchema = lazyZodSchema(() =>
  z.strictObject({
    id: z.string().min(1),
    name: BotNameSchema,
    folder: z.string().max(FOLDER_MAX_LENGTH).regex(BOT_HOME_FOLDER_PATTERN),
    memberBotIds: z
      .array(z.string().min(1))
      .min(1)
      .refine((ids) => new Set(ids).size === ids.length, 'duplicate member bot id'),
    replyMode: BotGroupsManifestReplyModeSchema
  })
)

export const BotGroupsManifestSchema = lazyZodSchema(() =>
  z.strictObject({
    version: z.literal(BOT_GROUPS_MANIFEST_VERSION),
    groups: z
      .array(BotGroupsManifestEntrySchema)
      .refine(
        (groups) => new Set(groups.map((group) => group.id)).size === groups.length,
        'duplicate group id'
      )
  })
)

export type BotGroupsManifestReplyMode = z.infer<typeof BotGroupsManifestReplyModeSchema>
export type BotGroupsManifestEntry = z.infer<typeof BotGroupsManifestEntrySchema>
export type BotGroupsManifest = z.infer<typeof BotGroupsManifestSchema>

export type BotGroupsManifestValidation =
  | { ok: true; manifest: BotGroupsManifest }
  | { ok: false; reason: string }

function decodeJson(data: Uint8Array | string): unknown {
  // ignoreBOM keeps a leading BOM so JSON.parse rejects it, as validateBotJson does.
  const text =
    typeof data === 'string'
      ? data
      : new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(data)
  return JSON.parse(text)
}

/** Every object key at any depth (dicts nested in lists too). */
function allKeys(value: unknown): string[] {
  const keys: string[] = []
  const stack: unknown[] = [value]
  while (stack.length > 0) {
    const current = stack.pop()
    if (isPlainObject(current)) {
      keys.push(...Object.keys(current))
      stack.push(...Object.values(current))
    } else if (Array.isArray(current)) {
      stack.push(...current)
    }
  }
  return keys
}

function disallowedKey(record: unknown, allowed: ReadonlySet<string>): string | null {
  if (!isPlainObject(record)) {
    return null
  }
  const extra = Object.keys(record)
    .filter((key) => !allowed.has(key))
    .sort(compareCodePoints)
  return extra.length > 0 ? extra.map(pythonRepr).join(', ') : null
}

/** Unknown keys anywhere in the expected shape; checked before types so the reason names the key. */
function structuralReason(document: Record<string, unknown>): string | null {
  const top = disallowedKey(document, MANIFEST_KEYS)
  if (top) {
    return `disallowed key ${top} not in allowlist`
  }
  const groups = Array.isArray(document.groups) ? document.groups : []
  for (const [index, entry] of groups.entries()) {
    const extra =
      disallowedKey(entry, ENTRY_KEYS) ??
      (isPlainObject(entry) ? disallowedKey(entry.replyMode, REPLY_MODE_KEYS) : null)
    if (extra) {
      return `groups[${index}]: disallowed key ${extra} not in allowlist`
    }
  }
  return null
}

/** Ok with the parsed manifest, else a reason naming keys or fields but never their values. */
export function validateBotGroupsManifest(data: Uint8Array | string): BotGroupsManifestValidation {
  let document: unknown
  try {
    document = decodeJson(data)
  } catch {
    return { ok: false, reason: 'not valid UTF-8 JSON' }
  }
  if (!isPlainObject(document)) {
    return { ok: false, reason: 'not a JSON object' }
  }
  const sensitive = allKeys(document).find((key) => {
    const lowered = key.toLowerCase()
    return BOT_JSON_SENSITIVE_KEY_PATTERNS.some((pattern) => lowered.includes(pattern))
  })
  if (sensitive !== undefined) {
    return { ok: false, reason: `sensitive key ${pythonRepr(sensitive)} not allowed` }
  }
  if (document.version !== BOT_GROUPS_MANIFEST_VERSION) {
    return { ok: false, reason: 'unsupported manifest version' }
  }
  const structural = structuralReason(document)
  if (structural) {
    return { ok: false, reason: structural }
  }
  const parsed = BotGroupsManifestSchema.safeParse(document)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    const field = issue?.path.map(String).join('.') || 'manifest'
    return { ok: false, reason: `invalid field ${pythonRepr(field)}` }
  }
  return { ok: true, manifest: parsed.data }
}

/** A restored bot that matches a registered bot by id or (in any case) by name. */
export type BotRegistrationConflict = {
  kind: 'id_conflict' | 'name_conflict'
  folder: string
  incomingId: string
  incomingName: string
  existingBotId: string
  existingBotName: string
  existingFolder: string
}

/** Never an overwrite: skip leaves the registered bot alone, rename registers beside it. */
export type BotConflictResolution = 'skip' | 'rename'

export type BotRegistrationSummary = {
  registered: { id: string; name: string; folder: string }[]
  /** Bot ids already registered in the same folder. */
  alreadyRegistered: string[]
  conflicts: BotRegistrationConflict[]
  skipped: { folder: string; reason: string }[]
  /** Incoming bot id to the id it was registered under after a rename. */
  idRemap: Record<string, string>
}

export type BotGroupConflict = {
  kind: 'id_conflict' | 'name_conflict'
  incomingId: string
  incomingName: string
  existingGroupId: string
  existingGroupName: string
}

export type BotGroupConflictResolution = 'skip' | 'rename'

export type BotGroupRestoreSummary = {
  restored: { id: string; name: string; folder: string }[]
  /** Group ids already present with the same members. */
  alreadyRegistered: string[]
  conflicts: BotGroupConflict[]
  skipped: { name: string; reason: string }[]
}

export type PostRestoreRegistrationResult = {
  bots: BotRegistrationSummary
  groups: BotGroupRestoreSummary
}

/** Bot conflicts are keyed by restored folder, group conflicts by incoming group id. */
export type PostRestoreResolutions = {
  bots?: Record<string, BotConflictResolution>
  groups?: Record<string, BotGroupConflictResolution>
}
