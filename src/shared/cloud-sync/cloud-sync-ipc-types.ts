// The Cloud Sync IPC contract: what crosses to the renderer (never a password, token or raw key
// except the explicit one-time key reveal) and the lazy Zod schemas main validates every input with.
import * as z from 'zod'
import type { SecretSealing } from '../secure-storage/secret-store'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import type { PostRestoreRegistrationResult } from './cloud-sync-bot-groups-schema'
import { PREFER_MODES, SYNC_SCOPES } from './cloud-sync-constants'
import type { CloudSyncState, SyncScope, UndoResult } from './cloud-sync-types'

export const SUPABASE_URL_MAX_CHARS = 2048
export const PUBLISHABLE_KEY_MAX_CHARS = 512
export const EMAIL_MAX_CHARS = 320
export const PASSWORD_MAX_CHARS = 1024
export const RECOVERY_KEY_MAX_CHARS = 256
export const PAUSE_REASON_MAX_CHARS = 200
const SNAPSHOT_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/

/** Safe vault metadata; never a secret value. */
export type CloudSyncVaultStatus = {
  readonly hasRecoveryKey: boolean
  readonly recoveryKeyFingerprint: string | null
  readonly hasCredentials: boolean
  readonly hasRefreshToken: boolean
  readonly hasPassword: boolean
  readonly sealing: SecretSealing
  /** Null when new secrets can be stored; otherwise why the vault refuses writes. */
  readonly writeRefusal: string | null
  /** Set when stored secrets exist but could not be unsealed or parsed. */
  readonly error: string | null
}

/** Non-secret connection settings; the password never lives here. */
export type CloudSyncPublicConfig = {
  readonly supabaseUrl: string
  readonly publishableKey: string
  readonly email: string
}

/** A pre-apply snapshot as the UI lists it; the manifest's per-file entries stay in main. */
export type CloudSyncSnapshotView = {
  readonly name: string
  readonly createdAt: string | null
  readonly operation: string | null
  readonly prefer: string | null
  readonly fileCount: number
}

export type CloudSyncStatusSnapshot = {
  readonly config: CloudSyncPublicConfig
  readonly signedIn: boolean
  readonly userId: string | null
  readonly vault: CloudSyncVaultStatus
  readonly state: CloudSyncState
  readonly localBotCount: number
  readonly localGroupCount: number
  readonly snapshots: readonly CloudSyncSnapshotView[]
  readonly device: string
}

export type CloudSyncFileEntry = {
  readonly scope: SyncScope
  readonly owner: string
  readonly path: string
  readonly label: string
}

export type CloudSyncPushPreview = {
  readonly added: readonly CloudSyncFileEntry[]
  readonly updated: readonly CloudSyncFileEntry[]
  readonly deletions: readonly CloudSyncFileEntry[]
  readonly remoteOnly: readonly CloudSyncFileEntry[]
  readonly unchangedCount: number
  readonly totalLocalCount: number
  readonly warnings: readonly string[]
}

export type CloudSyncPushResult = {
  readonly uploaded: number
  readonly deleted: number
  readonly unchanged: number
  readonly remoteOnly: number
  readonly total: number
}

export type CloudSyncRestorePreview = {
  readonly localOnly: readonly CloudSyncFileEntry[]
  readonly remoteOnly: readonly CloudSyncFileEntry[]
  readonly identical: readonly CloudSyncFileEntry[]
  readonly differing: readonly CloudSyncFileEntry[]
  readonly totalRemoteCount: number
}

export type CloudSyncRestoreResult = {
  readonly filesWritten: number
  readonly snapshotName: string | null
  readonly registration: PostRestoreRegistrationResult
}

export type CloudSyncRecoveryKeyExport = {
  readonly fingerprint: string
  readonly recoveryKeyB64: string
}

export type CloudSyncRecoveryKeyImport = { readonly fingerprint: string }

export type CloudSyncVersionRow = {
  readonly version: number
  readonly createdAt: string
  readonly deleted: boolean
  readonly sha256Prefix: string
  readonly updatedByDevice: string | null
}

export type CloudSyncVersionListResult =
  | { readonly available: true; readonly versions: readonly CloudSyncVersionRow[] }
  | { readonly available: false; readonly reason: string; readonly versions: readonly [] }

export type CloudSyncRollbackResult = { readonly version: number; readonly deleted: boolean }

const trimmedString = (max: number) => z.string().trim().max(max)

/** `""` (not configured) or an `https://` URL; trailing slashes are dropped. */
export function normalizeSupabaseUrl(raw: string): string | null {
  const trimmed = raw.trim().replace(/\/+$/, '')
  if (trimmed === '') {
    return ''
  }
  try {
    const url = new URL(trimmed)
    const plain = url.username === '' && url.password === '' && url.search === '' && !url.hash
    return url.protocol === 'https:' && url.hostname !== '' && plain ? trimmed : null
  } catch {
    return null
  }
}

const SupabaseUrlSchema = () =>
  trimmedString(SUPABASE_URL_MAX_CHARS).refine(
    (value) => normalizeSupabaseUrl(value) !== null,
    'Supabase URL must be an https:// address'
  )

const PublishableKeySchema = () =>
  trimmedString(PUBLISHABLE_KEY_MAX_CHARS).regex(/^\S*$/, 'publishable key cannot contain spaces')

const EmailSchema = () => trimmedString(EMAIL_MAX_CHARS)

const SyncScopeSchema = () => z.enum(SYNC_SCOPES)

const ResolutionSchema = () => z.enum(['skip', 'rename'])

const ResolutionsSchema = () =>
  z.strictObject({
    bots: z.record(z.string().min(1).max(200), ResolutionSchema()).optional(),
    groups: z.record(z.string().min(1).max(200), ResolutionSchema()).optional()
  })

const FileKeyShape = () => ({
  scope: SyncScopeSchema(),
  owner: z.string().min(1).max(200),
  path: z.string().min(1).max(4096)
})

export const SaveConfigInputSchema = lazyZodSchema(() =>
  z.strictObject({
    supabaseUrl: SupabaseUrlSchema(),
    publishableKey: PublishableKeySchema(),
    email: EmailSchema().pipe(z.union([z.literal(''), z.email()]))
  })
)

export const SignInInputSchema = lazyZodSchema(() =>
  z.strictObject({
    supabaseUrl: SupabaseUrlSchema().optional(),
    publishableKey: PublishableKeySchema().optional(),
    email: EmailSchema().pipe(z.email()),
    password: z.string().min(1).max(PASSWORD_MAX_CHARS)
  })
)

export const GenerateKeyInputSchema = lazyZodSchema(() =>
  z.strictObject({ replaceExisting: z.boolean() })
)

export const ImportKeyInputSchema = lazyZodSchema(() =>
  z.strictObject({ recoveryKeyB64: z.string().trim().min(1).max(RECOVERY_KEY_MAX_CHARS) })
)

export const PushInputSchema = lazyZodSchema(() => z.strictObject({ prune: z.boolean() }))

export const ApplyRestoreInputSchema = lazyZodSchema(() =>
  z.strictObject({
    prefer: z.enum(PREFER_MODES).default('local'),
    resolutions: ResolutionsSchema().optional()
  })
)

export const ReconcileInputSchema = lazyZodSchema(() =>
  z.strictObject({ resolutions: ResolutionsSchema() })
)

export const UndoInputSchema = lazyZodSchema(() =>
  z.strictObject({ name: z.string().regex(SNAPSHOT_NAME_PATTERN).nullable().optional() })
)

export const ListVersionsInputSchema = lazyZodSchema(() => z.strictObject(FileKeyShape()))

export const RollbackFileInputSchema = lazyZodSchema(() =>
  z.strictObject({ ...FileKeyShape(), version: z.number().int().positive() })
)

export const PauseInputSchema = lazyZodSchema(() =>
  z.strictObject({ reason: trimmedString(PAUSE_REASON_MAX_CHARS).nullable().optional() })
)

export type SaveConfigInput = z.input<typeof SaveConfigInputSchema>
export type SignInInput = z.input<typeof SignInInputSchema>
export type GenerateKeyInput = z.input<typeof GenerateKeyInputSchema>
export type ImportKeyInput = z.input<typeof ImportKeyInputSchema>
export type PushInput = z.input<typeof PushInputSchema>
export type ApplyRestoreInput = z.input<typeof ApplyRestoreInputSchema>
export type ReconcileInput = z.input<typeof ReconcileInputSchema>
export type UndoInput = z.input<typeof UndoInputSchema>
export type ListVersionsInput = z.input<typeof ListVersionsInputSchema>
export type RollbackFileInput = z.input<typeof RollbackFileInputSchema>
export type PauseInput = z.input<typeof PauseInputSchema>

/** `window.api.cloudSync`: every call is an explicit user action; nothing syncs in the background. */
export type CloudSyncApi = {
  getStatus: () => Promise<CloudSyncStatusSnapshot>
  saveConfig: (input: SaveConfigInput) => Promise<CloudSyncStatusSnapshot>
  signIn: (input: SignInInput) => Promise<CloudSyncStatusSnapshot>
  signOut: () => Promise<CloudSyncStatusSnapshot>
  generateRecoveryKey: (input: GenerateKeyInput) => Promise<CloudSyncRecoveryKeyExport>
  importRecoveryKey: (input: ImportKeyInput) => Promise<CloudSyncRecoveryKeyImport>
  exportRecoveryKey: () => Promise<CloudSyncRecoveryKeyExport>
  previewPush: (input: PushInput) => Promise<CloudSyncPushPreview>
  applyPush: (input: PushInput) => Promise<CloudSyncPushResult>
  previewRestore: () => Promise<CloudSyncRestorePreview>
  applyRestore: (input: ApplyRestoreInput) => Promise<CloudSyncRestoreResult>
  reconcileRegistration: (input: ReconcileInput) => Promise<PostRestoreRegistrationResult>
  undoSnapshot: (input: UndoInput) => Promise<UndoResult>
  listRemoteFiles: () => Promise<CloudSyncFileEntry[]>
  listFileVersions: (input: ListVersionsInput) => Promise<CloudSyncVersionListResult>
  rollbackFile: (input: RollbackFileInput) => Promise<CloudSyncRollbackResult>
  pause: (input: PauseInput) => Promise<CloudSyncStatusSnapshot>
  resume: () => Promise<CloudSyncStatusSnapshot>
}
