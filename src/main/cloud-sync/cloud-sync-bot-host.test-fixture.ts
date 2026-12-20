import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { vi, type Mock } from 'vitest'
import type { Store } from '../persistence/loading-store/store'
import { createStore } from '../persistence/persistence-test-harness'
import { RuntimeProjectGroupController } from '../runtime/repositories/runtime-project-group-controller'
import { BotController } from '../bots/bot-controller'
import { localBotHomeFilesystem } from '../bots/bot-home'

export type BotHostFixture = {
  store: Store
  controller: BotController
  notifyBotsWritten: Mock<(catalogChanged: boolean) => void>
  deleteFolderWorkspace: Mock<(id: string) => Promise<void>>
}

/** A real profile Store (BotPersistence inside) and a real BotController homed at `botsRoot`. */
export function makeBotHost(botsRoot: string, slackIconsRoot: string): BotHostFixture {
  const store = createStore()
  const projectGroups = new RuntimeProjectGroupController({
    getStore: () => store,
    resolveRepo: vi.fn(),
    notifyReposChanged: vi.fn(),
    resolveFolderConnectionId: () => null,
    teardownFolderWorkspacePtys: vi.fn(async () => undefined),
    acquireFileWatcherRemoval: vi.fn(async () => ({ finish: async () => undefined })),
    cleanupRemovedFolderWorkspaceState: vi.fn(),
    emitWorktreeLifecycle: vi.fn()
  })
  const notifyBotsWritten = vi.fn<(catalogChanged: boolean) => void>()
  const deleteFolderWorkspace = vi.fn(async (id: string) => {
    store.removeFolderWorkspace?.(id)
  })
  const controller = new BotController({
    getStore: () => store,
    notifyBotsWritten,
    createFolderWorkspace: async (input) =>
      (await projectGroups.createFolderWorkspace(input)).folderWorkspace,
    deleteFolderWorkspace,
    deleteBotAutomations: vi.fn(async () => undefined),
    leaveBotGroups: vi.fn(async () => {}),
    botsRoot: () => botsRoot,
    slackIconsRoot: () => slackIconsRoot,
    filesystem: localBotHomeFilesystem,
    forgetBot: vi.fn()
  })
  return { store, controller, notifyBotsWritten, deleteFolderWorkspace }
}

export type RestoredBotFixture = { folder: string; id: string; name: string; agent?: string }

/** The four bots of the reference setup, as a sync-down leaves their homes. */
export const RESTORED_BOTS: readonly RestoredBotFixture[] = [
  { folder: 'com-ga', id: '11111111-1111-4111-8111-111111111111', name: 'Com Ga' },
  { folder: 'com-suon', id: '22222222-2222-4222-8222-222222222222', name: 'Com Suon' },
  { folder: 'su', id: '33333333-3333-4333-8333-333333333333', name: 'Su', agent: 'codex' },
  { folder: 'trung-luoc', id: '44444444-4444-4444-8444-444444444444', name: 'Trung Luoc' }
]

export const soulOf = (bot: RestoredBotFixture): string =>
  `# ${bot.name}\n\nNhật ký của ${bot.name} — giữ nguyên từng byte ✓\r\n`
export const memoryOf = (bot: RestoredBotFixture): string =>
  `# Memory\n\n- 2026-12-01: ${bot.folder} remembers this\n`

/** Writes a restored home: bot.json as Orca writes it, plus the user's SOUL.md, MEMORY.md and memory/. */
export async function writeRestoredBot(
  botsRoot: string,
  bot: RestoredBotFixture,
  botJson?: Record<string, unknown> | string
): Promise<void> {
  const home = join(botsRoot, bot.folder)
  await mkdir(join(home, 'memory'), { recursive: true })
  const json =
    typeof botJson === 'string'
      ? botJson
      : `${JSON.stringify(
          botJson ?? {
            id: bot.id,
            name: bot.name,
            agent: bot.agent ?? 'claude',
            avatar: null,
            members: []
          },
          null,
          2
        )}\n`
  await writeFile(join(home, 'bot.json'), json)
  await writeFile(join(home, 'SOUL.md'), soulOf(bot))
  await writeFile(join(home, 'MEMORY.md'), memoryOf(bot))
  await writeFile(join(home, 'memory', 'notes.md'), `notes of ${bot.folder}\n`)
}
