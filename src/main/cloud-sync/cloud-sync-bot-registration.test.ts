import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { closeTestStores, testState } from '../persistence/persistence-test-harness'
import { isBotsProjectGroup } from '../bots/bot-home'
import { registerRestoredBots, scanRestoredBotCandidates } from './cloud-sync-bot-registration'
import {
  makeBotHost,
  memoryOf,
  RESTORED_BOTS,
  soulOf,
  writeRestoredBot
} from './cloud-sync-bot-host.test-fixture'

vi.mock('electron', () => ({ app: { getPath: () => testState.dir } }))
vi.mock('../ssh/config/ssh-config-parser', () => ({
  loadUserSshConfig: vi.fn(() => []),
  sshConfigHostsToTargets: vi.fn(() => [])
}))
vi.mock('../telemetry/client', () => ({ track: vi.fn() }))

const SECRET = 'xoxb-REAL-SECRET-VALUE'

let tmp: string
let botsRoot: string
let host: ReturnType<typeof makeBotHost>

beforeEach(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'orca-cloud-sync-register-'))
  testState.dir = join(tmp, 'profile')
  botsRoot = join(tmp, 'bots')
  await mkdir(botsRoot, { recursive: true })
  host = makeBotHost(botsRoot, join(tmp, 'slack-icons'))
})

afterEach(async () => {
  await closeTestStores()
  await rm(tmp, { recursive: true, force: true })
})

const read = (...parts: string[]) => readFile(join(botsRoot, ...parts), 'utf8')

describe('registerRestoredBots', () => {
  it('registers every restored bot through Orca with its own id, home workspace and kept soul', async () => {
    for (const bot of RESTORED_BOTS) {
      await writeRestoredBot(botsRoot, bot)
    }

    const summary = await registerRestoredBots(host.controller, botsRoot)

    expect(summary).toEqual({
      registered: RESTORED_BOTS.map(({ id, name, folder }) => ({ id, name, folder })),
      alreadyRegistered: [],
      conflicts: [],
      skipped: [],
      idRemap: {}
    })
    const saved = host.store.getBots()
    expect(saved.map((bot) => [bot.id, bot.name, bot.folder])).toEqual(
      RESTORED_BOTS.map(({ id, name, folder }) => [id, name, folder])
    )
    expect(saved.find((bot) => bot.folder === 'su')?.agent).toBe('codex')
    const botsGroup = host.store
      .getProjectGroups()
      .find((group) => isBotsProjectGroup(group, botsRoot))
    expect(botsGroup).toBeDefined()
    const workspaces = host.store.getFolderWorkspaces()
    for (const bot of saved) {
      expect(bot.firstRun).toBeUndefined()
      expect(bot.paused).toBe(false)
      expect(bot.chatSessionId).toBeNull()
      const workspace = workspaces.find((entry) => entry.id === bot.folderWorkspaceId)
      expect(workspace?.projectGroupId).toBe(botsGroup?.id)
      expect(workspace?.folderPath).toBe(join(botsRoot, bot.folder))
    }
    for (const bot of RESTORED_BOTS) {
      expect(await read(bot.folder, 'SOUL.md')).toBe(soulOf(bot))
      expect(await read(bot.folder, 'MEMORY.md')).toBe(memoryOf(bot))
      expect(await read(bot.folder, 'memory', 'notes.md')).toBe(`notes of ${bot.folder}\n`)
      expect(await read(bot.folder, 'CLAUDE.md')).toBe('@AGENTS.md\n')
      expect(await read(bot.folder, 'AGENTS.md')).toContain(`You are ${bot.name}, a bot`)
      expect(JSON.parse(await read(bot.folder, 'bot.json')).id).toBe(bot.id)
    }
    expect(host.notifyBotsWritten).toHaveBeenCalledWith(true)
  })

  it('is idempotent: a second run registers nothing and reports every bot as already registered', async () => {
    for (const bot of RESTORED_BOTS) {
      await writeRestoredBot(botsRoot, bot)
    }
    await registerRestoredBots(host.controller, botsRoot)
    const workspaceCount = host.store.getFolderWorkspaces().length

    const again = await registerRestoredBots(host.controller, botsRoot)

    expect(again.registered).toEqual([])
    expect(again.conflicts).toEqual([])
    expect(again.alreadyRegistered).toEqual(RESTORED_BOTS.map((bot) => bot.id))
    expect(host.store.getBots()).toHaveLength(4)
    expect(host.store.getFolderWorkspaces()).toHaveLength(workspaceCount)
  })

  it('reports id and case-insensitive name conflicts without touching the registered bots, then renames on request', async () => {
    const existing = await host.controller.create({ name: 'Com Ga' })
    const existingSoul = await read(existing.folder, 'SOUL.md')
    const idTwin = { folder: 'su-restored', id: existing.id, name: 'Su Restored' }
    const nameTwin = {
      folder: 'com-ga-home',
      id: 'nnnnnnnn-0000-4000-8000-000000000000',
      name: 'COM GA'
    }
    await writeRestoredBot(botsRoot, idTwin)
    await writeRestoredBot(botsRoot, nameTwin)
    const before = structuredClone(host.store.getBots())

    const summary = await registerRestoredBots(host.controller, botsRoot)

    expect(summary.registered).toEqual([])
    expect(summary.conflicts).toEqual([
      {
        kind: 'name_conflict',
        folder: 'com-ga-home',
        incomingId: nameTwin.id,
        incomingName: 'COM GA',
        existingBotId: existing.id,
        existingBotName: 'Com Ga',
        existingFolder: existing.folder
      },
      {
        kind: 'id_conflict',
        folder: 'su-restored',
        incomingId: existing.id,
        incomingName: 'Su Restored',
        existingBotId: existing.id,
        existingBotName: 'Com Ga',
        existingFolder: existing.folder
      }
    ])
    expect(host.store.getBots()).toEqual(before)
    const scan = await scanRestoredBotCandidates(botsRoot, host.store.getBots())
    expect(scan.conflicts.map((conflict) => conflict.kind)).toEqual([
      'name_conflict',
      'id_conflict'
    ])
    expect(scan.alreadyRegistered).toEqual([existing.id])

    const resolved = await registerRestoredBots(host.controller, botsRoot, {
      resolutions: { 'su-restored': 'rename', 'com-ga-home': 'rename' }
    })

    expect(resolved.conflicts).toEqual([])
    expect(resolved.registered.map(({ name, folder }) => [name, folder])).toEqual([
      ['COM GA 2', 'com-ga-home'],
      ['Su Restored', 'su-restored']
    ])
    const newId = resolved.idRemap[existing.id]
    expect(newId).toMatch(/^[0-9a-f-]{36}$/)
    expect(newId).not.toBe(existing.id)
    expect(resolved.registered[1].id).toBe(newId)
    expect(resolved.registered[0].id).toBe(nameTwin.id)
    expect(host.store.getBots().find((bot) => bot.id === existing.id)).toEqual(before[0])
    expect(await read(existing.folder, 'SOUL.md')).toBe(existingSoul)
    expect(JSON.parse(await read(existing.folder, 'bot.json')).id).toBe(existing.id)
    expect(JSON.parse(await read('su-restored', 'bot.json')).id).toBe(newId)
    expect(await read('su-restored', 'SOUL.md')).toBe(soulOf(idTwin))

    const settled = await registerRestoredBots(host.controller, botsRoot)
    expect(settled.registered).toEqual([])
    expect(settled.conflicts).toEqual([])
    expect(settled.alreadyRegistered).toHaveLength(3)
  })

  it('skips unsafe or malformed bot.json, symlinks and the _orca-sync folder but registers the rest', async () => {
    const [good] = RESTORED_BOTS
    await writeRestoredBot(botsRoot, good)
    const leaky = { folder: 'leaky', id: 'leaky-id', name: 'Leaky' }
    await writeRestoredBot(botsRoot, leaky, { id: 'leaky-id', name: 'Leaky', api_token: SECRET })
    await writeRestoredBot(botsRoot, { folder: 'broken', id: 'x', name: 'Broken' }, '{"id": ')
    await writeRestoredBot(botsRoot, { folder: 'Upper', id: 'u', name: 'Upper' })
    await mkdir(join(botsRoot, '_orca-sync', 'memory'), { recursive: true })
    await writeFile(join(botsRoot, '_orca-sync', 'memory', 'bot-groups.json'), '{}')
    await writeFile(join(botsRoot, '_orca-sync', 'bot.json'), '{"id":"sync","name":"Sync"}')
    await mkdir(join(botsRoot, 'group-orca'), { recursive: true })
    await symlink(join(botsRoot, good.folder), join(botsRoot, 'linked'))

    const summary = await registerRestoredBots(host.controller, botsRoot)

    expect(summary.registered.map((bot) => bot.folder)).toEqual([good.folder])
    expect(summary.skipped.map((entry) => entry.folder)).toEqual(['Upper', 'broken', 'leaky'])
    expect(summary.skipped.find((entry) => entry.folder === 'leaky')?.reason).toContain(
      "sensitive key 'api_token'"
    )
    expect(JSON.stringify(summary)).not.toContain(SECRET)
    expect(host.store.getBots().map((bot) => bot.id)).toEqual([good.id])
    expect(await readFile(join(botsRoot, 'leaky', 'bot.json'), 'utf8')).toContain(SECRET)
  })
})
