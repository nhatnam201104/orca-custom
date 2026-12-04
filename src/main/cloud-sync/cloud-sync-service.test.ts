import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BotGroup } from '../../shared/bots/bot-group'
import { restoreBotGroup } from '../bots/bot-group-restore'
import type { BotGroupRuntime } from '../bots/bot-group-runtime'
import { BotGroupStore } from '../bots/bot-group-store'
import { closeTestStores, testState } from '../persistence/persistence-test-harness'
import SyncDatabase from '../sqlite/sync-database'
import type { BotGroupsHost } from './cloud-sync-bot-groups'
import { registerRestoredBots } from './cloud-sync-bot-registration'
import { makeBotHost, RESTORED_BOTS, writeRestoredBot } from './cloud-sync-bot-host.test-fixture'
import { CloudSyncSecretVault } from './cloud-sync-secret-vault'
import { CloudSyncService } from './cloud-sync-service'
import {
  FakeSupabaseServer,
  fakeClientFactory,
  keychainStore,
  TEST_EMAIL,
  TEST_PASSWORD,
  TEST_PUBLISHABLE_KEY,
  TEST_URL
} from './cloud-sync-service.test-fixture'

const sessions = vi.hoisted(() => {
  const started: string[] = []
  return { started }
})
vi.mock('electron', () => ({ app: { getPath: () => testState.dir } }))
vi.mock('../ssh/config/ssh-config-parser', () => ({
  loadUserSshConfig: vi.fn(() => []),
  sshConfigHostsToTargets: vi.fn(() => [])
}))
vi.mock('../telemetry/client', () => ({ track: vi.fn() }))
vi.mock('../bots/bot-chat-session', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  startBotSession: vi.fn(async (_runtime: unknown, _bot: unknown, input: { sessionId: string }) => {
    sessions.started.push(input.sessionId)
    return input.sessionId
  })
}))

const [comGa, , su] = RESTORED_BOTS
const ORCA_GROUP: BotGroup = {
  id: 'aaaaaaaa-0000-4000-8000-000000000001',
  name: 'Orca',
  hostId: 'local',
  revision: 3,
  folder: 'group-orca',
  folderWorkspaceId: 'ws-1',
  createdAt: 1,
  members: [su, comGa].map((bot) => ({ botId: bot.id, sessionId: `bot-group-member-${bot.id}` })),
  replyMode: { kind: 'bot', botId: comGa.id }
}

type Machine = {
  service: CloudSyncService
  vault: CloudSyncSecretVault
  home: string
  botsRoot: string
  configDir: string
}

let tmp: string
let now: number
let server: FakeSupabaseServer
let host: ReturnType<typeof makeBotHost>
let database: SyncDatabase
let groups: BotGroupsHost

beforeEach(async () => {
  sessions.started.length = 0
  tmp = await mkdtemp(join(tmpdir(), 'orca-cloud-sync-service-'))
  testState.dir = join(tmp, 'profile')
  now = 1_800_000_000
  server = new FakeSupabaseServer(() => now)
  // The restoring machine's real bot controller and group store.
  host = makeBotHost(join(tmp, 'new', '.orca', 'bots'), join(tmp, 'slack-icons'))
  database = new SyncDatabase(join(tmp, 'orchestration.sqlite'))
  const store = new BotGroupStore(database)
  const runtime = { bots: host.controller, deleteFolderWorkspace: host.deleteFolderWorkspace }
  const fake = { store, runtime, queues: new Map(), changed: vi.fn(), named: (g: BotGroup) => g }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: restore reads only the store, queues, change hooks, the bot controller and workspace deletion; member sessions are mocked above.
  const runtimeGroups = fake as unknown as BotGroupRuntime
  groups = { store, runtime, restore: (input) => restoreBotGroup(runtimeGroups, input) }
})

afterEach(async () => {
  database.close()
  await closeTestStores()
  await rm(tmp, { recursive: true, force: true })
})

/** A computer with its own home, bots folder, sync config and keychain vault. */
async function machine(
  name: string,
  options: { liveGroups?: BotGroup[]; onAfterRestore?: () => void } = {}
): Promise<Machine> {
  const home = join(tmp, name)
  const botsRoot = join(home, '.orca', 'bots')
  const configDir = join(home, '.config', 'orca-sync')
  await mkdir(botsRoot, { recursive: true })
  const vault = new CloudSyncSecretVault({
    filePath: join(home, 'profile', 'cloud-sync', 'secrets.json'),
    secretStore: keychainStore()
  })
  const liveGroups = options.liveGroups
  const service = new CloudSyncService({
    homeDir: () => home,
    botsRoot: () => botsRoot,
    configDir: () => configDir,
    device: () => `${name}-device`,
    vault,
    bots: host.controller,
    groups: liveGroups ? { ...groups, store: { list: () => liveGroups } } : groups,
    createClient: fakeClientFactory(server),
    onAfterRestore: options.onAfterRestore,
    nowSec: () => now
  })
  return { service, vault, home, botsRoot, configDir }
}

async function signIn(target: Machine): Promise<void> {
  await target.service.signIn({
    supabaseUrl: `${TEST_URL}/`,
    publishableKey: TEST_PUBLISHABLE_KEY,
    email: TEST_EMAIL,
    password: TEST_PASSWORD
  })
}

/** The old computer: four bots, one group, a global skill, signed in with a fresh key. */
async function oldComputer(): Promise<{ old: Machine; recoveryKeyB64: string }> {
  const old = await machine('old', { liveGroups: [ORCA_GROUP] })
  for (const bot of RESTORED_BOTS) {
    await writeRestoredBot(old.botsRoot, bot)
  }
  await mkdir(join(old.home, '.claude', 'skills', 'notes'), { recursive: true })
  await writeFile(join(old.home, '.claude', 'skills', 'notes', 'SKILL.md'), 'notes skill\n')
  await signIn(old)
  const { recoveryKeyB64 } = await old.service.generateRecoveryKey(false)
  return { old, recoveryKeyB64 }
}

describe('CloudSyncService', () => {
  it('keeps the Python config keys, drops plaintext secrets and refuses a non-https URL', async () => {
    const target = await machine('cfg')
    await mkdir(target.configDir, { recursive: true })
    const legacy = {
      supabase_url: 'https://old.supabase.co',
      publishable_key: 'old',
      email: 'old@example.com',
      password_file: '~/.config/orca-sync/supabase-password',
      drive_backup_dir: '/backups',
      password: 'plaintext-Secret-1'
    }
    await writeFile(join(target.configDir, 'config.json'), JSON.stringify(legacy))

    const status = await target.service.saveConfig({
      supabaseUrl: `${TEST_URL}///`,
      publishableKey: TEST_PUBLISHABLE_KEY,
      email: TEST_EMAIL
    })

    expect(status.config).toEqual({
      supabaseUrl: TEST_URL,
      publishableKey: TEST_PUBLISHABLE_KEY,
      email: TEST_EMAIL
    })
    const saved = JSON.parse(await readFile(join(target.configDir, 'config.json'), 'utf8'))
    expect(Object.keys(saved)).toEqual([
      'supabase_url',
      'publishable_key',
      'email',
      'password_file',
      'drive_backup_dir'
    ])
    expect(saved.drive_backup_dir).toBe('/backups')
    await expect(
      target.service.saveConfig({ supabaseUrl: 'http://x.co', publishableKey: 'k', email: '' })
    ).rejects.toThrow('https://')
  })

  it('stores only a rotating refresh token, renews it after a restart and never reports secrets', async () => {
    const first = await machine('auth')
    await expect(
      first.service.signIn({
        supabaseUrl: TEST_URL,
        publishableKey: TEST_PUBLISHABLE_KEY,
        email: TEST_EMAIL,
        password: 'wrong-Password-1'
      })
    ).rejects.toThrow('Invalid login credentials')
    expect((await first.vault.status()).hasCredentials).toBe(false)

    await signIn(first)
    const { recoveryKeyB64 } = await first.service.generateRecoveryKey(false)
    const stored = await first.vault.getCredentials()
    expect(stored).toEqual({ refreshToken: server.issuedTokens[0], password: null })

    // Same session reused while fresh: no refresh.
    await first.service.listRemoteFiles()
    expect(server.refreshCalls).toBe(0)

    // A restart keeps nothing in memory; the stored token is exchanged and its successor saved.
    const restarted = await machine('auth')
    await restarted.service.listRemoteFiles()
    expect(server.refreshCalls).toBe(1)
    const rotated = (await restarted.vault.getCredentials()).refreshToken
    expect(rotated).toBe(server.issuedTokens[2])
    expect(server.liveRefreshTokens.has(stored.refreshToken ?? '')).toBe(false)

    // Close to expiry, the next call renews again.
    now += 3600
    await restarted.service.listRemoteFiles()
    expect(server.refreshCalls).toBe(2)

    const status = await restarted.service.getStatus()
    expect(status).toMatchObject({ signedIn: true, userId: 'user-1' })
    const reported = JSON.stringify(status)
    for (const secret of [TEST_PASSWORD, recoveryKeyB64, ...server.issuedTokens]) {
      expect(reported).not.toContain(secret)
    }
    const vaultText = await readFile(join(first.home, 'profile', 'cloud-sync', 'secrets.json'))
    expect(vaultText.toString()).not.toContain(TEST_PASSWORD)
  })

  it('signs out without losing the recovery key, then asks to sign in again', async () => {
    const target = await machine('out')
    await signIn(target)
    const generated = await target.service.generateRecoveryKey(false)
    await expect(target.service.generateRecoveryKey(false)).rejects.toThrow('already stored')

    const status = await target.service.signOut()

    expect(status.signedIn).toBe(false)
    expect(status.vault).toMatchObject({ hasRecoveryKey: true, hasCredentials: false })
    expect(status.vault.recoveryKeyFingerprint).toBe(generated.fingerprint)
    expect(await target.service.exportRecoveryKey()).toEqual(generated)
    await expect(target.service.listRemoteFiles()).rejects.toThrow('sign in to Supabase first')
  })

  it('refuses to sign in when the OS keychain cannot seal the token', async () => {
    const target = await machine('nokeychain')
    const vault = new CloudSyncSecretVault({
      filePath: join(target.home, 'vault.json'),
      secretStore: keychainStore(false)
    })
    const service = new CloudSyncService({
      homeDir: () => target.home,
      botsRoot: () => target.botsRoot,
      configDir: () => target.configDir,
      device: () => 'd',
      vault,
      bots: host.controller,
      groups,
      createClient: fakeClientFactory(server)
    })
    await expect(signIn({ ...target, service, vault })).rejects.toThrow('OS keychain')
    expect(server.signInCalls).toBe(0)
  })

  it('restores a new computer end to end: preview, apply, register bots and groups, undo', async () => {
    const { old, recoveryKeyB64 } = await oldComputer()
    const pushPreview = await old.service.previewPush(false)
    expect(pushPreview.added.map((entry) => entry.label)).toContain('skills/notes/SKILL.md')
    expect(pushPreview.added.map((entry) => entry.label)).toContain('bots/su/SOUL.md')
    expect(pushPreview.deletions).toEqual([])
    expect(await old.service.applyPush(false)).toMatchObject({
      uploaded: pushPreview.added.length,
      deleted: 0,
      total: pushPreview.totalLocalCount
    })

    const onAfterRestore = vi.fn()
    const fresh = await machine('new', { onAfterRestore })
    expect((await fresh.service.getStatus()).localBotCount).toBe(0)
    await expect(fresh.service.previewRestore()).rejects.toThrow('Supabase URL')
    await signIn(fresh)
    await expect(fresh.service.previewRestore()).rejects.toThrow('recovery key first')
    await expect(fresh.service.importRecoveryKey('not-base64')).rejects.toThrow('not valid base64')
    await fresh.service.importRecoveryKey(` ${recoveryKeyB64}\n`)

    const preview = await fresh.service.previewRestore()
    expect(preview.remoteOnly.length).toBe(preview.totalRemoteCount)
    expect([preview.localOnly, preview.identical, preview.differing]).toEqual([[], [], []])
    expect(JSON.stringify(preview)).not.toContain('notes skill')

    // Two clicks at once: the second run waits and finds nothing left to write.
    const [restored, again] = await Promise.all([
      fresh.service.applyRestore(),
      fresh.service.applyRestore()
    ])
    expect(restored.filesWritten).toBe(preview.totalRemoteCount)
    expect(again.filesWritten).toBe(0)
    expect(restored.registration.bots.registered).toHaveLength(4)
    expect(restored.registration.groups.restored).toEqual([
      { id: ORCA_GROUP.id, name: 'Orca', folder: 'group-orca' }
    ])
    expect(onAfterRestore).toHaveBeenCalledTimes(2)
    expect(await readFile(join(fresh.home, '.claude/skills/notes/SKILL.md'), 'utf8')).toBe(
      'notes skill\n'
    )
    const status = await fresh.service.getStatus()
    expect(status).toMatchObject({ localBotCount: 4, localGroupCount: 1 })
    expect(status.snapshots.map((snapshot) => snapshot.name)).toEqual([restored.snapshotName])
    expect(status.snapshots[0]).toMatchObject({ operation: 'pull', prefer: 'local' })

    const undone = await fresh.service.undoSnapshot(restored.snapshotName)
    expect(undone.removed).toBe(preview.totalRemoteCount)
    await expect(readFile(join(fresh.home, '.claude/skills/notes/SKILL.md'))).rejects.toThrow()
  })

  it('reports a name clash instead of overwriting, then registers the incoming bot on Rename', async () => {
    const { old, recoveryKeyB64 } = await oldComputer()
    await old.service.applyPush(false)
    const fresh = await machine('new')
    // A different bot already uses the name "Su" here.
    await writeRestoredBot(fresh.botsRoot, { ...su, folder: 'su-local', id: crypto.randomUUID() })
    expect((await registerRestoredBots(host.controller, fresh.botsRoot)).registered).toHaveLength(1)
    await signIn(fresh)
    await fresh.service.importRecoveryKey(recoveryKeyB64)

    const result = await fresh.service.applyRestore('local')
    const conflict = result.registration.bots.conflicts.find((entry) => entry.folder === 'su')
    expect(conflict).toMatchObject({ kind: 'name_conflict', incomingName: 'Su' })

    const settled = await fresh.service.reconcileRegistration({ bots: { su: 'rename' } })
    expect(settled.bots.conflicts).toEqual([])
    expect(settled.bots.registered.map((bot) => bot.folder)).toEqual(['su'])
    expect(host.controller.list().filter((bot) => bot.name.startsWith('Su'))).toHaveLength(2)
  })

  it('gates every sync behind pause until resumed', async () => {
    const { old } = await oldComputer()
    const paused = await old.service.pause('moving machines')
    expect(paused.state).toMatchObject({ paused: true, paused_reason: 'moving machines' })
    await expect(old.service.applyPush(false)).rejects.toThrow('paused')
    await expect(old.service.previewRestore()).rejects.toThrow('paused')
    expect(server.files.size).toBe(0)

    expect((await old.service.resume()).state.paused).toBe(false)
    expect((await old.service.applyPush(false)).uploaded).toBeGreaterThan(0)
  })

  it('lists versions, explains a missing history table and rolls a file back', async () => {
    const { old } = await oldComputer()
    const skill = join(old.home, '.claude', 'skills', 'notes', 'SKILL.md')
    await old.service.applyPush(false)
    await writeFile(skill, 'notes skill v2\n')
    await old.service.applyPush(false)
    const fileKey = { scope: 'global_skill' as const, owner: 'claude', path: 'notes/SKILL.md' }

    server.versionsTableMissing = true
    const missing = await old.service.listFileVersions(fileKey)
    expect(missing).toMatchObject({ available: false, versions: [] })
    expect(missing.available ? '' : missing.reason).toContain('sync_file_versions')

    server.versionsTableMissing = false
    const history = await old.service.listFileVersions(fileKey)
    expect(history.versions.map((row) => row.version)).toEqual([2, 1])
    expect(history.versions[0]).toMatchObject({ deleted: false, updatedByDevice: 'old-device' })
    expect(history.versions[0].sha256Prefix).toHaveLength(12)

    expect(await old.service.rollbackFile(fileKey, 1)).toEqual({ version: 1, deleted: false })
    const remote = await old.service.listFileVersions(fileKey)
    expect(remote.versions.map((row) => row.version)).toEqual([3, 2, 1])
    await rm(skill)
    const fresh = await machine('new')
    await signIn(fresh)
    await fresh.service.importRecoveryKey((await old.service.exportRecoveryKey()).recoveryKeyB64)
    await fresh.service.applyRestore()
    expect(await readFile(join(fresh.home, '.claude/skills/notes/SKILL.md'), 'utf8')).toBe(
      'notes skill\n'
    )
  })
})
