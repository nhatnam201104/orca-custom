// The desktop Cloud Sync service behind the Settings pane: plain Node, every dependency injected.
// Every sync runs only when the user asks; mutating runs are serialized so a double click cannot race.
import type { Bot } from '../../shared/bot-types'
import type {
  PostRestoreRegistrationResult,
  PostRestoreResolutions
} from '../../shared/cloud-sync/cloud-sync-bot-groups-schema'
import { REMOTE_META_COLUMNS } from '../../shared/cloud-sync/cloud-sync-constants'
import { cloudSyncFileEntries } from '../../shared/cloud-sync/cloud-sync-file-entry'
import { validateItem } from '../../shared/cloud-sync/cloud-sync-filters-pure'
import type {
  CloudSyncFileEntry,
  CloudSyncPublicConfig,
  CloudSyncPushPreview,
  CloudSyncPushResult,
  CloudSyncRecoveryKeyExport,
  CloudSyncRestorePreview,
  CloudSyncRestoreResult,
  CloudSyncRollbackResult,
  CloudSyncStatusSnapshot,
  CloudSyncVersionListResult,
  SignInInput
} from '../../shared/cloud-sync/cloud-sync-ipc-types'
import type { FileKey, PreferMode, UndoResult } from '../../shared/cloud-sync/cloud-sync-types'
import {
  CloudSyncAuth,
  CloudSyncUserError,
  defaultClientFactory,
  type CloudSyncClientFactory
} from './cloud-sync-auth'
import { listSnapshots, undoSnapshot } from './cloud-sync-backups'
import type { BotGroupsHost } from './cloud-sync-bot-groups'
import type { RestoredBotRegistrar } from './cloud-sync-bot-registration'
import {
  loadCloudSyncConfig,
  saveCloudSyncConfig,
  validateCloudSyncConfig
} from './cloud-sync-config-store'
import { decodeRecoveryKey, generateRecoveryKey, keyFingerprint } from './cloud-sync-crypto'
import { planPush } from './cloud-sync-engine'
import { previewSyncDown, type SyncContext } from './cloud-sync-operations'
import {
  exportBotGroupsBeforeScan,
  preparePushWithBotGroups,
  reconcileRestoredBotsAndGroups,
  runSyncDownAndRegister,
  type PostRestoreHosts
} from './cloud-sync-post-restore'
import { rollbackFileToVersion } from './cloud-sync-rollback'
import { scanLocalFiles, type ScanRoots } from './cloud-sync-scanner'
import type { CloudSyncSecretVault } from './cloud-sync-secret-vault'
import { ensureNotPaused, loadState, pauseSync, resumeSync } from './cloud-sync-state'
import {
  pushPreview,
  pushResult,
  restorePreview,
  snapshotName,
  snapshotView,
  versionHistory
} from './cloud-sync-view-mapping'

export type CloudSyncServiceDeps = {
  readonly homeDir: () => string
  /** In Orca: `botsRootFolder()`, so isolated test homes and profiles are honored. */
  readonly botsRoot: () => string
  readonly configDir: () => string
  readonly device: () => string
  readonly vault: CloudSyncSecretVault
  readonly bots: RestoredBotRegistrar & { list(): Bot[] }
  readonly groups: BotGroupsHost
  readonly createClient?: CloudSyncClientFactory
  /** After files are restored and bots/groups registered, e.g. to refresh skill lists. */
  readonly onAfterRestore?: () => void
  readonly nowSec?: () => number
}

export class CloudSyncService {
  private readonly auth: CloudSyncAuth
  private queue: Promise<unknown> = Promise.resolve()

  constructor(private readonly deps: CloudSyncServiceDeps) {
    this.auth = new CloudSyncAuth(
      deps.vault,
      deps.createClient ?? defaultClientFactory,
      deps.nowSec ?? (() => Date.now() / 1000)
    )
  }

  private roots(): ScanRoots {
    const { homeDir, botsRoot, configDir } = this.deps
    return { homeDir: homeDir(), botsRoot: botsRoot(), configDir: configDir() }
  }

  private hosts(): PostRestoreHosts {
    return { bots: this.deps.bots, groups: this.deps.groups }
  }

  /** Runs mutating work one at a time, in click order; a failure does not block the next run. */
  private serialized<T>(work: () => Promise<T>): Promise<T> {
    const run = this.queue.then(work, work)
    this.queue = run.catch(() => undefined)
    return run
  }

  private config(): Promise<CloudSyncPublicConfig> {
    return loadCloudSyncConfig(this.deps.configDir())
  }

  private async recoveryKey(): Promise<Buffer> {
    const key = await this.deps.vault.getRecoveryKeyBytes()
    if (key === null) {
      throw new CloudSyncUserError('Import or generate a recovery key first.')
    }
    return key
  }

  private async context(): Promise<SyncContext> {
    const remote = await this.auth.authenticated(await this.config())
    return {
      roots: this.roots(),
      remote,
      key: await this.recoveryKey(),
      device: this.deps.device()
    }
  }

  async getStatus(): Promise<CloudSyncStatusSnapshot> {
    const configDir = this.deps.configDir()
    const vault = await this.deps.vault.status()
    const session = this.auth.session()
    return {
      config: await this.config(),
      signedIn: session !== null || vault.hasRefreshToken,
      userId: session?.userId ?? null,
      vault,
      state: await loadState(configDir),
      localBotCount: this.deps.bots.list().length,
      localGroupCount: this.deps.groups.store.list().length,
      snapshots: (await listSnapshots(configDir)).map(snapshotView),
      device: this.deps.device()
    }
  }

  async saveConfig(config: CloudSyncPublicConfig): Promise<CloudSyncStatusSnapshot> {
    await saveCloudSyncConfig(this.deps.configDir(), config)
    return this.getStatus()
  }

  async signIn(input: SignInInput): Promise<CloudSyncStatusSnapshot> {
    const stored = await this.config()
    const config = validateCloudSyncConfig({
      supabaseUrl: input.supabaseUrl ?? stored.supabaseUrl,
      publishableKey: input.publishableKey ?? stored.publishableKey,
      email: input.email
    })
    if (!config.email || !input.password) {
      throw new CloudSyncUserError('Enter your Supabase email and password.')
    }
    await this.auth.signIn(config, config.email, input.password)
    await saveCloudSyncConfig(this.deps.configDir(), config)
    return this.getStatus()
  }

  async signOut(): Promise<CloudSyncStatusSnapshot> {
    await this.auth.signOut()
    return this.getStatus()
  }

  /** Returns the new key once; refuses to replace an existing key unless asked to. */
  async generateRecoveryKey(replaceExisting: boolean): Promise<CloudSyncRecoveryKeyExport> {
    if (!replaceExisting && (await this.deps.vault.status()).hasRecoveryKey) {
      throw new CloudSyncUserError('A recovery key is already stored; confirm replacing it.')
    }
    const key = generateRecoveryKey()
    await this.deps.vault.storeRecoveryKey(key)
    return { fingerprint: keyFingerprint(key), recoveryKeyB64: key.toString('base64') }
  }

  async importRecoveryKey(recoveryKeyB64: string): Promise<{ fingerprint: string }> {
    const key = decodeRecoveryKey(recoveryKeyB64, 'the pasted text')
    await this.deps.vault.storeRecoveryKey(key)
    return { fingerprint: keyFingerprint(key) }
  }

  async exportRecoveryKey(): Promise<CloudSyncRecoveryKeyExport> {
    const key = await this.recoveryKey()
    return { fingerprint: keyFingerprint(key), recoveryKeyB64: key.toString('base64') }
  }

  async previewPush(prune: boolean): Promise<CloudSyncPushPreview> {
    const remote = await this.auth.authenticated(await this.config())
    const roots = this.roots()
    const warnings: string[] = []
    await exportBotGroupsBeforeScan(roots.botsRoot, this.deps.groups.store)
    const items = await scanLocalFiles(roots, (message) => warnings.push(message))
    const plan = planPush(items, await remote.listFiles(REMOTE_META_COLUMNS), prune)
    return pushPreview(plan, items.length, warnings)
  }

  applyPush(prune: boolean): Promise<CloudSyncPushResult> {
    return this.serialized(async () => {
      const plan = await preparePushWithBotGroups(
        await this.context(),
        this.deps.groups.store,
        prune
      )
      return pushResult(plan)
    })
  }

  async previewRestore(): Promise<CloudSyncRestorePreview> {
    return restorePreview(await previewSyncDown(await this.context()))
  }

  applyRestore(
    prefer: PreferMode = 'local',
    resolutions: PostRestoreResolutions = {}
  ): Promise<CloudSyncRestoreResult> {
    return this.serialized(async () => {
      const { result, registration } = await runSyncDownAndRegister(
        await this.context(),
        this.hosts(),
        { prefer, resolutions }
      )
      this.deps.onAfterRestore?.()
      return {
        filesWritten: result.filesWritten,
        snapshotName: snapshotName(result.snapshot),
        registration
      }
    })
  }

  /** Settles reported bot/group conflicts from what is already on disk; downloads nothing. */
  reconcileRegistration(
    resolutions: PostRestoreResolutions
  ): Promise<PostRestoreRegistrationResult> {
    return this.serialized(() =>
      reconcileRestoredBotsAndGroups(this.hosts(), this.deps.botsRoot(), resolutions)
    )
  }

  undoSnapshot(name?: string | null): Promise<UndoResult> {
    return this.serialized(() => undoSnapshot(this.deps.configDir(), name))
  }

  async listRemoteFiles(): Promise<CloudSyncFileEntry[]> {
    const remote = await this.auth.authenticated(await this.config())
    return cloudSyncFileEntries(await remote.listFiles(REMOTE_META_COLUMNS, true))
  }

  async listFileVersions(fileKey: FileKey): Promise<CloudSyncVersionListResult> {
    validateItem(fileKey.scope, fileKey.owner, fileKey.path)
    const remote = await this.auth.authenticated(await this.config())
    return versionHistory(remote, fileKey)
  }

  rollbackFile(fileKey: FileKey, version: number): Promise<CloudSyncRollbackResult> {
    return this.serialized(async () => {
      await ensureNotPaused(this.deps.configDir())
      const remote = await this.auth.authenticated(await this.config())
      const { scope, owner, path } = fileKey
      const chosen = await rollbackFileToVersion(
        remote,
        await this.recoveryKey(),
        { scope, owner, path },
        version,
        this.deps.device()
      )
      return { version: chosen.version, deleted: chosen.deleted === true }
    })
  }

  async pause(reason: string | null = null): Promise<CloudSyncStatusSnapshot> {
    await pauseSync(this.deps.configDir(), reason || null)
    return this.getStatus()
  }

  async resume(): Promise<CloudSyncStatusSnapshot> {
    await resumeSync(this.deps.configDir())
    return this.getStatus()
  }
}
