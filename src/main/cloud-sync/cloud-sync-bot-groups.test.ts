import { mkdir, mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BotGroup } from '../../shared/bots/bot-group'
import {
  BOT_GROUPS_MANIFEST_OWNER,
  BOT_GROUPS_MANIFEST_PATH,
  type BotGroupsManifest
} from '../../shared/cloud-sync/cloud-sync-bot-groups-schema'
import { validateItem } from '../../shared/cloud-sync/cloud-sync-filters-pure'
import { isBotsProjectGroup } from '../bots/bot-home'
import { restoreBotGroup } from '../bots/bot-group-restore'
import type { BotGroupRuntime } from '../bots/bot-group-runtime'
import { BotGroupStore } from '../bots/bot-group-store'
import { closeTestStores, testState } from '../persistence/persistence-test-harness'
import SyncDatabase from '../sqlite/sync-database'
import {
  botGroupsManifestFile,
  readBotGroupsManifestFile,
  renamedGroupId,
  renderBotGroupsManifest,
  restoreBotGroupsFromManifest,
  writeBotGroupsManifestFile,
  type BotGroupsHost
} from './cloud-sync-bot-groups'
import { makeBotHost, RESTORED_BOTS, writeRestoredBot } from './cloud-sync-bot-host.test-fixture'
import { generateRecoveryKey } from './cloud-sync-crypto'
import { executePush } from './cloud-sync-engine'
import { MemoryRemote, writeTree } from './cloud-sync-memory-remote.test-fixture'
import { reconcileRestoredBotsAndGroups } from './cloud-sync-post-restore'
import { b64, callPython, pythonAvailable } from './cloud-sync-python-bridge.test-fixture'
import { defaultScanRoots, scanLocalFiles } from './cloud-sync-scanner'

const sessions = vi.hoisted(() => {
  const started: string[] = []
  const closed: string[] = []
  return { started, closed }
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
vi.mock('../bots/bot-mail-chat', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  closeMemberChat: vi.fn(async (_runtime: unknown, member: { sessionId: string }) => {
    sessions.closed.push(member.sessionId)
  })
}))

const [comGa, comSuon, su, trungLuoc] = RESTORED_BOTS
const ORCA = {
  id: 'aaaaaaaa-0000-4000-8000-000000000001',
  name: 'Orca',
  folder: 'group-orca',
  memberBotIds: [su.id, comGa.id],
  replyMode: { kind: 'bot' as const, botId: comGa.id }
}
const FACEGATE = {
  id: 'aaaaaaaa-0000-4000-8000-000000000002',
  name: 'Facegate',
  folder: 'group-facegate',
  memberBotIds: [comSuon.id, trungLuoc.id],
  replyMode: { kind: 'all' as const }
}

let tmp: string
let botsRoot: string
let host: ReturnType<typeof makeBotHost>
let database: SyncDatabase
let groups: BotGroupsHost
let groupStore: BotGroupStore

beforeEach(async () => {
  sessions.started.length = 0
  sessions.closed.length = 0
  tmp = await mkdtemp(join(tmpdir(), 'orca-cloud-sync-groups-'))
  testState.dir = join(tmp, 'profile')
  botsRoot = join(tmp, 'bots')
  await mkdir(botsRoot, { recursive: true })
  host = makeBotHost(botsRoot, join(tmp, 'slack-icons'))
  database = new SyncDatabase(join(tmp, 'orchestration.sqlite'))
  const store = new BotGroupStore(database)
  groupStore = store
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

async function registerBots(): Promise<void> {
  for (const bot of RESTORED_BOTS) {
    await writeRestoredBot(botsRoot, bot)
  }
}

async function writeManifest(entries: BotGroupsManifest['groups']): Promise<void> {
  await writeTree(botsRoot, {
    [`${BOT_GROUPS_MANIFEST_OWNER}/${BOT_GROUPS_MANIFEST_PATH}`]: renderBotGroupsManifest({
      version: 1,
      groups: entries
    })
  })
}

/** A live group as Orca keeps it, with everything that must never be synced. */
function liveGroup(entry: typeof ORCA | typeof FACEGATE, workspace: string): BotGroup {
  return {
    id: entry.id,
    name: entry.name,
    hostId: 'local',
    revision: 3,
    folder: entry.folder,
    folderWorkspaceId: workspace,
    createdAt: 1,
    members: entry.memberBotIds.map((botId) => ({ botId, sessionId: `bot-group-member-${botId}` })),
    formerSessionIds: ['bot-group-member-old'],
    threads: [{ id: 'thread-1', createdAt: 2, members: [], formerSessionIds: ['s-old'] }],
    replyMode: entry.replyMode
  }
}

describe('bot groups manifest', () => {
  it('exports only id, name, folder, members and reply mode, and never rewrites an unchanged manifest', async () => {
    const path = botGroupsManifestFile(botsRoot)
    expect(await writeBotGroupsManifestFile(botsRoot, [])).toBe(false)
    expect(await readBotGroupsManifestFile(botsRoot)).toBeNull()

    const live = [liveGroup(ORCA, 'ws-1'), liveGroup(FACEGATE, 'ws-2')]
    expect(await writeBotGroupsManifestFile(botsRoot, live)).toBe(true)
    const text = await readFile(path, 'utf8')
    for (const banned of ['sessionId', 'formerSessionIds', 'threads', 'remoteMembers', 'ws-1']) {
      expect(text).not.toContain(banned)
    }
    expect(text).not.toContain('bot-group-member-')
    expect(text.startsWith('{\n  "groups": [\n    {\n      "folder": "group-facegate"')).toBe(true)
    expect(text.endsWith('\n  "version": 1\n}\n')).toBe(true)
    expect(await readBotGroupsManifestFile(botsRoot)).toEqual({
      ok: true,
      manifest: { version: 1, groups: [FACEGATE, ORCA] }
    })

    const mtime = (await stat(path)).mtimeMs
    expect(await writeBotGroupsManifestFile(botsRoot, live.toReversed())).toBe(false)
    expect((await stat(path)).mtimeMs).toBe(mtime)

    expect(await writeBotGroupsManifestFile(botsRoot, [])).toBe(true)
    expect(await readFile(path, 'utf8')).toBe('{\n  "groups": [],\n  "version": 1\n}\n')
  })

  it('restores groups on a fresh machine with their ids, folders and reply modes on fresh sessions, idempotently', async () => {
    await registerBots()
    await writeManifest([FACEGATE, ORCA])
    await mkdir(join(botsRoot, 'group-orca'))

    const first = await reconcileRestoredBotsAndGroups({ bots: host.controller, groups }, botsRoot)

    expect(first.bots.registered).toHaveLength(4)
    expect(first.groups).toEqual({
      restored: [
        { id: FACEGATE.id, name: 'Facegate', folder: 'group-facegate' },
        { id: ORCA.id, name: 'Orca', folder: 'group-orca' }
      ],
      alreadyRegistered: [],
      conflicts: [],
      skipped: []
    })
    const saved = groups.store.list()
    const botsGroup = host.store.getProjectGroups().find((g) => isBotsProjectGroup(g, botsRoot))
    for (const entry of [FACEGATE, ORCA]) {
      const group = saved.find((g) => g.id === entry.id)
      expect(group).toMatchObject({ name: entry.name, folder: entry.folder, revision: 1 })
      expect(group?.replyMode).toEqual(entry.replyMode)
      expect(group?.members.map((m) => m.botId)).toEqual(entry.memberBotIds)
      expect(group?.threads).toBeUndefined()
      const workspace = host.store
        .getFolderWorkspaces()
        .find((w) => w.id === group?.folderWorkspaceId)
      expect(workspace).toMatchObject({
        projectGroupId: botsGroup?.id,
        folderPath: join(botsRoot, entry.folder)
      })
    }
    const sessionIds = saved.flatMap((g) => g.members.map((m) => m.sessionId))
    expect(sessionIds).toEqual(sessions.started)
    expect(new Set(sessionIds).size).toBe(4)
    expect(sessionIds.every((id) => /^bot-group-member-[0-9a-f-]{36}$/.test(id))).toBe(true)

    const again = await reconcileRestoredBotsAndGroups({ bots: host.controller, groups }, botsRoot)
    expect(again.groups.restored).toEqual([])
    expect(again.groups.alreadyRegistered).toEqual([FACEGATE.id, ORCA.id])
    expect(again.bots.alreadyRegistered).toHaveLength(4)
    expect(sessions.started).toHaveLength(4)
    expect(groups.store.list()).toEqual(saved)
  })

  it('reports group id and name conflicts without overwriting, then restores beside them on rename', async () => {
    await registerBots()
    await reconcileRestoredBotsAndGroups({ bots: host.controller, groups }, botsRoot)
    const mine = { ...liveGroup({ ...ORCA, memberBotIds: [su.id] }, 'ws-mine'), name: 'Mine' }
    const twin = { ...liveGroup(FACEGATE, 'ws-twin'), id: 'local-facegate', name: 'FACEGATE' }
    groupStore.put(mine)
    groupStore.put(twin)
    await mkdir(join(botsRoot, 'group-orca'))
    await writeManifest([FACEGATE, ORCA])
    const before = groups.store.list()

    const summary = await restoreBotGroupsFromManifest(groups, botsRoot)

    expect(summary.restored).toEqual([])
    expect(summary.conflicts).toEqual([
      {
        kind: 'name_conflict',
        incomingId: FACEGATE.id,
        incomingName: 'Facegate',
        existingGroupId: 'local-facegate',
        existingGroupName: 'FACEGATE'
      },
      {
        kind: 'id_conflict',
        incomingId: ORCA.id,
        incomingName: 'Orca',
        existingGroupId: ORCA.id,
        existingGroupName: 'Mine'
      }
    ])
    expect(groups.store.list()).toEqual(before)

    const resolutions = { [FACEGATE.id]: 'rename', [ORCA.id]: 'rename' } as const
    const renamed = await restoreBotGroupsFromManifest(groups, botsRoot, { resolutions })

    expect(renamed.conflicts).toEqual([])
    expect(renamed.restored).toEqual([
      { id: FACEGATE.id, name: 'Facegate 2', folder: 'group-facegate-2' },
      { id: renamedGroupId(ORCA.id), name: 'Orca', folder: 'group-orca-2' }
    ])
    expect(groupStore.get(ORCA.id)).toEqual(mine)
    expect(groupStore.get('local-facegate')).toEqual(twin)
    const settled = await restoreBotGroupsFromManifest(groups, botsRoot, { resolutions })
    expect(settled.restored).toEqual([])
    expect(settled.alreadyRegistered).toEqual([FACEGATE.id, renamedGroupId(ORCA.id)])
  })

  it('skips a group whose member bot is missing, restores the rest, and follows renamed bot ids', async () => {
    await registerBots()
    const existing = await host.controller.create({ name: 'Elsewhere' })
    const renamedBot = { folder: 'moved-bot', id: existing.id, name: 'Moved Bot' }
    await writeRestoredBot(botsRoot, renamedBot)
    const ghost = { ...FACEGATE, id: 'ghost-group', name: 'Ghost', folder: 'group-ghost' }
    const moved = {
      ...ORCA,
      id: 'moved-group',
      name: 'Moved',
      folder: 'group-moved',
      memberBotIds: [existing.id, su.id],
      replyMode: { kind: 'bot' as const, botId: existing.id }
    }
    await writeManifest([{ ...ghost, memberBotIds: [su.id, 'missing-bot-id'] }, moved, ORCA])

    const result = await reconcileRestoredBotsAndGroups(
      { bots: host.controller, groups },
      botsRoot,
      { bots: { 'moved-bot': 'rename' } }
    )

    const newBotId = result.bots.idRemap[existing.id]
    expect(newBotId).toBeDefined()
    expect(result.groups.skipped).toEqual([
      { name: 'Ghost', reason: 'missing bot(s): missing-bot-id' }
    ])
    expect(result.groups.restored.map((g) => g.id)).toEqual(['moved-group', ORCA.id])
    const restoredMoved = groupStore.get('moved-group')
    expect(restoredMoved.members.map((m) => m.botId)).toEqual([newBotId, su.id])
    expect(restoredMoved.replyMode).toEqual({ kind: 'bot', botId: newBotId })
    expect(groups.store.list().some((g) => g.id === 'ghost-group')).toBe(false)
  })
})

const hasPython = await pythonAvailable()

describe.skipIf(!hasPython)('bot groups manifest interop with Python orca-sync', () => {
  it('Python scans, validates and restores (bot, _orca-sync, memory/bot-groups.json)', async () => {
    const home = join(tmp, 'home')
    const roots = defaultScanRoots(home)
    await writeTree(roots.botsRoot, {
      'com-suon/SOUL.md': 'soul',
      'com-suon/bot.json': JSON.stringify({ id: comSuon.id, name: comSuon.name })
    })
    await writeBotGroupsManifestFile(roots.botsRoot, [
      liveGroup(FACEGATE, 'ws'),
      liveGroup(ORCA, 'ws2')
    ])
    const item = ['bot', BOT_GROUPS_MANIFEST_OWNER, BOT_GROUPS_MANIFEST_PATH] as const
    expect(validateItem(...item)).toEqual(['memory', 'bot-groups.json'])
    expect(
      await callPython<(string | null)[]>({ op: 'validate_item', cases: [item] }, tmp)
    ).toEqual([null])

    const tsItems = await scanLocalFiles(roots)
    const pyItems = await callPython<string[][]>({ op: 'scan', home }, tmp)
    expect(tsItems.map((i) => [i.scope, i.owner, i.path, i.sha256])).toEqual(pyItems)
    expect(pyItems.map((i) => i.slice(0, 3))).toContainEqual([...item])

    const key = generateRecoveryKey()
    const remote = new MemoryRemote()
    await executePush(tsItems, remote, key, 'ts-device')
    const target = join(tmp, 'py-target')
    const restored = await callPython<{ written: number }>(
      {
        op: 'restore',
        key: b64(key),
        rows: [...remote.files.values()],
        target,
        config_dir: join(tmp, 'py-config'),
        prefer: 'local'
      },
      tmp
    )
    expect(restored.written).toBe(tsItems.length)
    const targetRoot = defaultScanRoots(target).botsRoot
    expect(await readFile(botGroupsManifestFile(targetRoot))).toEqual(
      await readFile(botGroupsManifestFile(roots.botsRoot))
    )
    expect(await readBotGroupsManifestFile(targetRoot)).toEqual({
      ok: true,
      manifest: { version: 1, groups: [FACEGATE, ORCA] }
    })
  })
})
