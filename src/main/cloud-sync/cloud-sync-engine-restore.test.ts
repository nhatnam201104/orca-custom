import { lstat, readdir, readFile, symlink, utimes, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { fileKeyId } from '../../shared/cloud-sync/cloud-sync-filters-pure'
import {
  DecryptionError,
  RestoreError,
  RollbackError,
  StateError,
  UndoError
} from '../../shared/cloud-sync/cloud-sync-types'
import { listSnapshots, undoSnapshot } from './cloud-sync-backups'
import { generateRecoveryKey } from './cloud-sync-crypto'
import { executePush, planPush } from './cloud-sync-engine'
import {
  MemoryRemote,
  makeTempDir,
  removeTempDir,
  sampleHome,
  writeTree
} from './cloud-sync-memory-remote.test-fixture'
import { runPush, runSyncDown } from './cloud-sync-operations'
import { applySyncDown, planSyncDown } from './cloud-sync-restore'
import { listFileVersions, resolveRemoteFile, rollbackFileToVersion } from './cloud-sync-rollback'
import { defaultScanRoots, scanLocalFiles, type ScanRoots } from './cloud-sync-scanner'
import { loadState, pauseSync, resumeSync } from './cloud-sync-state'

const BOT = '.config/Orca MSW/bots/com-suon'
const key = generateRecoveryKey()
let tmp: string
let source: ScanRoots
let target: ScanRoots
let configDir: string
let remote: MemoryRemote

const exists = async (path: string): Promise<boolean> =>
  lstat(path).then(
    () => true,
    () => false
  )

beforeEach(async () => {
  tmp = await makeTempDir('engine')
  source = defaultScanRoots(join(tmp, 'source'))
  target = defaultScanRoots(join(tmp, 'target'))
  configDir = target.configDir
  remote = new MemoryRemote()
  await writeTree(source.homeDir, sampleHome())
})

afterEach(async () => {
  await removeTempDir(tmp)
})

describe('scanner', () => {
  it('collects only allowlisted files and a sanitized MCP manifest', async () => {
    await symlink(
      join(source.homeDir, '.claude.json'),
      join(source.homeDir, '.claude/rules/link.md')
    )
    const warnings: string[] = []
    const items = await scanLocalFiles(source, (message) => warnings.push(message))
    expect(items.map((item) => `${item.scope}/${item.owner}/${item.path}`)).toEqual([
      'bot/com-suon/MEMORY.md',
      'bot/com-suon/SOUL.md',
      'bot/com-suon/bot.json',
      'bot/com-suon/memory/journal/2026-12.md',
      'bot/com-suon/skills/correct/SKILL.md',
      'global_agent/claude/code-reviewer.md',
      'global_rule/claude/common/agents.md',
      'global_skill/claude/notebooklm/SKILL.md',
      'global_skill/claude/notebooklm/images/example.png',
      'mcp_server/claude/mcp-servers.json'
    ])
    const manifest = Buffer.from(items.at(-1)!.data).toString('utf8')
    expect(manifest).not.toMatch(/SECRET|user:pass|frag/)
    expect(JSON.parse(manifest)).toEqual([
      { name: 'docs', url: 'https://docs.example.com:8443/mcp' },
      { name: 'search', url: 'https://mcp.example.com/mcp/' }
    ])
    expect(warnings).toEqual([])
  })

  it('skips an unsafe bot.json with a value-free warning', async () => {
    await writeFile(
      join(source.homeDir, BOT, 'bot.json'),
      '{"id":"x","name":"y","slackToken":"xoxb-SECRET"}'
    )
    const warnings: string[] = []
    const items = await scanLocalFiles(source, (message) => warnings.push(message))
    expect(items.some((item) => item.path === 'bot.json')).toBe(false)
    expect(warnings).toEqual([
      "skipping bot/com-suon/bot.json: sensitive key 'slackToken' not allowed"
    ])
  })
})

describe('push', () => {
  it('uploads once, is idempotent, and batches by 25', async () => {
    await writeTree(
      source.homeDir,
      Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`.claude/agents/a${i}.md`, `a${i}`]))
    )
    const items = await scanLocalFiles(source)
    const first = await executePush(items, remote, key, 'dev-a')
    expect(first.uploads).toHaveLength(30)
    expect(remote.upsertBatches).toEqual([25, 5])
    expect(remote.logs[0]).toEqual({
      device: 'dev-a',
      action: 'push',
      detail: { uploaded: 30, deleted: 0, unchanged: 0, remote_only: 0, total: 30 }
    })
    const second = await executePush(items, remote, key, 'dev-a')
    expect(second.uploads).toHaveLength(0)
    expect(second.unchanged).toBe(30)
    expect(remote.upsertBatches).toEqual([25, 5])
  })

  it('only tombstones remote-only rows when prune is set', async () => {
    await executePush(await scanLocalFiles(source), remote, key, 'dev-a')
    const fewer = (await scanLocalFiles(source)).filter((item) => item.path !== 'SOUL.md')
    const kept = await executePush(fewer, remote, key, 'dev-a', false)
    expect(kept.deletions).toEqual([])
    expect(kept.remoteOnly.map((k) => k.path)).toEqual(['SOUL.md'])
    const pruned = await executePush(fewer, remote, key, 'dev-a', true)
    expect(pruned.deletions.map((k) => k.path)).toEqual(['SOUL.md'])
    const row = remote.files.get(fileKeyId({ scope: 'bot', owner: 'com-suon', path: 'SOUL.md' }))
    expect(row).toMatchObject({ deleted: true, ciphertext: '', sha256: '' })
    expect(
      planPush(fewer, await remote.listFiles(['scope', 'owner', 'path', 'sha256', 'deleted']), true)
        .deletions
    ).toEqual([])
  })
})

describe('sync down', () => {
  beforeEach(async () => {
    await executePush(await scanLocalFiles(source), remote, key, 'dev-a')
  })

  it('restores into an empty home and maps MCP into the config dir', async () => {
    const plan = await planSyncDown(remote, key, target)
    expect(plan.comparison.remoteOnly).toHaveLength(10)
    const result = await applySyncDown(plan, 'local', configDir, 'pull')
    expect(result.filesWritten).toBe(10)
    expect(await readFile(join(target.homeDir, BOT, 'SOUL.md'), 'utf8')).toBe('soul of com-suon')
    expect(await exists(join(target.configDir, 'mcp-servers.json'))).toBe(true)
    const again = await planSyncDown(remote, key, target)
    expect(again.comparison.identical).toHaveLength(10)
  })

  it('previews four groups and prefer=local writes only a .remote-<stamp> sidecar', async () => {
    await writeTree(target.homeDir, {
      [`${BOT}/SOUL.md`]: 'local soul edit',
      [`${BOT}/MEMORY.md`]: 'memory index',
      '.claude/agents/local-only.md': 'only here'
    })
    const plan = await planSyncDown(remote, key, target)
    expect(plan.comparison.differing.map((k) => k.path)).toEqual(['SOUL.md'])
    expect(plan.comparison.identical.map((k) => k.path)).toEqual(['MEMORY.md'])
    expect(plan.comparison.localOnly.map((k) => k.path)).toEqual(['local-only.md'])
    expect(plan.comparison.remoteOnly).toHaveLength(8)
    const now = new Date(Date.UTC(2026, 11, 4, 1, 2, 3))
    await applySyncDown(plan, 'local', configDir, 'pull', now)
    const bot = join(target.homeDir, BOT)
    expect(await readFile(join(bot, 'SOUL.md'), 'utf8')).toBe('local soul edit')
    expect(await readFile(join(bot, 'SOUL.md.remote-20261204T010203Z'), 'utf8')).toBe(
      'soul of com-suon'
    )
    expect(await readFile(join(target.homeDir, '.claude/agents/local-only.md'), 'utf8')).toBe(
      'only here'
    )
  })

  it('prefer=remote overwrites and prefer=newer keeps a .conflict copy', async () => {
    const soul = join(target.homeDir, BOT, 'SOUL.md')
    await writeTree(target.homeDir, { [`${BOT}/SOUL.md`]: 'old local' })
    await utimes(soul, 1000, 1000)
    await applySyncDown(await planSyncDown(remote, key, target), 'newer', configDir, 'pull')
    expect(await readFile(soul, 'utf8')).toBe('soul of com-suon')
    expect(await readFile(`${soul}.conflict`, 'utf8')).toBe('old local')

    await writeFile(soul, 'newest local')
    await utimes(soul, 4_000_000_000, 4_000_000_000)
    await applySyncDown(await planSyncDown(remote, key, target), 'newer', configDir, 'pull')
    expect(await readFile(soul, 'utf8')).toBe('newest local')
    expect(await readFile(`${soul}.conflict`, 'utf8')).toBe('soul of com-suon')

    await applySyncDown(await planSyncDown(remote, key, target), 'remote', configDir, 'pull')
    expect(await readFile(soul, 'utf8')).toBe('soul of com-suon')
  })

  it('verifies every row before touching disk', async () => {
    const id = fileKeyId({ scope: 'bot', owner: 'com-suon', path: 'MEMORY.md' })
    const row = remote.files.get(id)!
    remote.files.set(id, { ...row, sha256: '0'.repeat(64) })
    await expect(planSyncDown(remote, key, target)).rejects.toThrow(RestoreError)
    remote.files.set(id, { ...row, ciphertext: Buffer.from('x'.repeat(40)).toString('base64') })
    await expect(planSyncDown(remote, key, target)).rejects.toThrow(DecryptionError)
    await expect(planSyncDown(remote, generateRecoveryKey(), target)).rejects.toThrow(
      DecryptionError
    )
    expect(await exists(target.homeDir)).toBe(false)
  })

  it('refuses to write through a symlinked directory', async () => {
    await writeTree(tmp, { 'elsewhere/keep.txt': 'x' })
    await writeTree(target.homeDir, { '.claude/placeholder': '' })
    await symlink(join(tmp, 'elsewhere'), join(target.homeDir, '.claude/agents'))
    await expect(planSyncDown(remote, key, target)).rejects.toThrow('non-directory')
  })
})

describe('snapshots and undo', () => {
  beforeEach(async () => {
    await executePush(await scanLocalFiles(source), remote, key, 'dev-a')
  })

  it('undo restores overwritten bytes and removes created files and dirs', async () => {
    await writeTree(target.homeDir, { [`${BOT}/SOUL.md`]: 'local soul' })
    const result = await applySyncDown(
      await planSyncDown(remote, key, target),
      'remote',
      configDir,
      'pull'
    )
    expect(result.snapshot).not.toBeNull()
    const [snapshot] = await listSnapshots(configDir)
    expect(snapshot.name).toMatch(/^\d{8}T\d{6}Z$/)
    expect(snapshot.manifest).toMatchObject({
      operation: 'pull',
      prefer: 'remote',
      target_home: target.homeDir
    })

    const undone = await undoSnapshot(configDir)
    expect(undone).toMatchObject({ restored: 1, removed: 9, verified: 10 })
    expect(await readFile(join(target.homeDir, BOT, 'SOUL.md'), 'utf8')).toBe('local soul')
    expect(await exists(join(target.homeDir, BOT, 'memory'))).toBe(false)
    expect(await exists(join(target.homeDir, '.claude'))).toBe(false)
    expect(await readdir(join(target.homeDir, BOT))).toEqual(['SOUL.md'])
  })

  it('names same-second snapshots with _N suffixes and lists newest first', async () => {
    const now = new Date(Date.UTC(2026, 0, 1))
    const first = await applySyncDown(
      await planSyncDown(remote, key, target),
      'local',
      configDir,
      'pull',
      now
    )
    await writeFile(join(target.homeDir, BOT, 'SOUL.md'), 'changed')
    const second = await applySyncDown(
      await planSyncDown(remote, key, target),
      'remote',
      configDir,
      'pull',
      now
    )
    expect(first.snapshot!.endsWith('20260101T000000Z')).toBe(true)
    expect(second.snapshot!.endsWith('20260101T000000Z_1')).toBe(true)
    expect((await listSnapshots(configDir)).map((s) => s.name)).toEqual([
      '20260101T000000Z_1',
      '20260101T000000Z'
    ])
    await expect(undoSnapshot(configDir, 'missing')).rejects.toThrow(UndoError)
  })

  it('refuses undo when a backup blob is corrupt, leaving files untouched', async () => {
    await writeTree(target.homeDir, { [`${BOT}/SOUL.md`]: 'local soul' })
    const result = await applySyncDown(
      await planSyncDown(remote, key, target),
      'remote',
      configDir,
      'pull'
    )
    await writeFile(join(result.snapshot!, 'files', ...BOT.split('/'), 'SOUL.md'), 'tampered')
    await expect(undoSnapshot(configDir)).rejects.toThrow('missing or corrupt')
    expect(await readFile(join(target.homeDir, BOT, 'SOUL.md'), 'utf8')).toBe('soul of com-suon')
  })

  it('refuses manifests with traversal paths', async () => {
    const result = await applySyncDown(
      await planSyncDown(remote, key, target),
      'local',
      configDir,
      'pull'
    )
    const manifestPath = join(result.snapshot!, 'manifest.json')
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
    manifest.entries[0].rel_path = '../escape'
    await writeFile(manifestPath, JSON.stringify(manifest))
    await expect(undoSnapshot(configDir)).rejects.toThrow('invalid path in snapshot manifest')
  })
})

describe('rollback', () => {
  it('rolls a file back to a verified earlier version', async () => {
    await executePush(await scanLocalFiles(source), remote, key, 'dev-a')
    await writeFile(join(source.homeDir, BOT, 'SOUL.md'), 'second soul')
    await executePush(await scanLocalFiles(source), remote, key, 'dev-a')
    const fileKey = resolveRemoteFile(await remote.listFiles(['scope', 'owner', 'path']), 'SOUL.md')
    const versions = await listFileVersions(remote, fileKey)
    expect(versions.map((v) => v.version)).toEqual([2, 1])
    await rollbackFileToVersion(remote, key, fileKey, 1, 'dev-b')
    expect(remote.logs.at(-1)).toEqual({
      device: 'dev-b',
      action: 'rollback',
      detail: { version: 1, rolled_back: 1 }
    })
    const plan = await planSyncDown(remote, key, target)
    const soul = [...plan.remote.values()].find((file) => file.key.path === 'SOUL.md')!
    expect(Buffer.from(soul.data).toString('utf8')).toBe('soul of com-suon')
  })

  it('rejects ambiguous specs, unverifiable versions and a missing table', async () => {
    await writeTree(source.homeDir, { '.config/Orca MSW/bots/other/SOUL.md': 'other soul' })
    await executePush(await scanLocalFiles(source), remote, key, 'dev-a')
    const rows = await remote.listFiles(['scope', 'owner', 'path'])
    expect(() => resolveRemoteFile(rows, 'SOUL.md')).toThrow('ambiguous')
    expect(resolveRemoteFile(rows, 'SOUL.md', 'bot', 'other').owner).toBe('other')
    expect(resolveRemoteFile(rows, 'bot/com-suon/SOUL.md').owner).toBe('com-suon')
    expect(() => resolveRemoteFile(rows, 'nope.md')).toThrow(RollbackError)
    const fileKey = { scope: 'bot', owner: 'com-suon', path: 'SOUL.md' }
    await expect(
      rollbackFileToVersion(remote, generateRecoveryKey(), fileKey, 1, 'd')
    ).rejects.toThrow(DecryptionError)
    await expect(rollbackFileToVersion(remote, key, fileKey, 9, 'd')).rejects.toThrow(
      'version 9 not found'
    )
    remote.versionsTableMissing = true
    await expect(listFileVersions(remote, fileKey)).rejects.toThrow(
      'sql/001_sync_file_versions.sql'
    )
  })
})

describe('pause gate and state', () => {
  it('blocks push and sync-down while paused and records outcomes', async () => {
    const context = { roots: { ...source, configDir }, remote, key, device: 'dev-a' }
    await pauseSync(configDir, 'travelling')
    await expect(runPush(context)).rejects.toThrow(StateError)
    await expect(runSyncDown({ ...context, roots: target })).rejects.toThrow('travelling')
    expect(remote.files.size).toBe(0)

    await resumeSync(configDir)
    await runPush(context)
    const state = await loadState(configDir)
    expect(state.paused).toBe(false)
    expect(state.last_sync_action).toBe('push')
    expect(state.last_sync_counts).toMatchObject({ uploaded: 10 })
    expect(Object.keys(state.adopted_homes)).toEqual([source.homeDir])

    const { result } = await runSyncDown({ ...context, roots: target })
    expect(result.filesWritten).toBe(10)
    expect(remote.logs.at(-1)!.action).toBe('pull')
  })

  it('rejects an unreadable state file', async () => {
    await writeTree(configDir, { 'state.json': '{not json' })
    await expect(loadState(configDir)).rejects.toThrow(StateError)
  })
})
