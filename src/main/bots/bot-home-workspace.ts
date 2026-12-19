import { dirname, join, relative, resolve } from 'node:path'
import type { Bot } from '../../shared/bot-types'
import { errnoCodeOrUnknown } from '../../shared/errors/errno-code'
import {
  isPathInsideOrEqual,
  normalizeRuntimePathForComparison
} from '../../shared/file-access/cross-platform-path'
import type { RuntimeStore } from '../runtime/construction/runtime-store-contract'
import type { BotControllerDependencies } from './bot-controller'
import { botHomeFolder, botsRootFolder, localBotHomeFilesystem } from './bot-home'
import {
  botsHomeCreateInput,
  botsProjectGroupId,
  makeBotsHome,
  type HomeStore
} from './bot-home-allocation'

export { makeBotsHome }

type AttachStore = HomeStore & Required<Pick<RuntimeStore, 'getFolderWorkspaces'>>
type HomeRecord = { folder: string; folderWorkspaceId: string }
type HomeDeps = Pick<BotControllerDependencies, 'botsRoot' | 'filesystem' | 'createFolderWorkspace'>

/** Homes `<bots root>/<folder>` as it already is on disk (restored by Cloud Sync): `fill` writes
 * into it, then its folder workspace in Bots is reused or made. Only a folder this call made
 * itself (`createIfMissing`) is removed on failure; a restored one holds the user's files. */
export async function attachExistingBotsHome(
  deps: HomeDeps,
  store: AttachStore,
  folder: string,
  name: string,
  agent: Bot['agent'],
  fill: (path: string, folder: string) => Promise<void> = async () => {},
  options: { createIfMissing?: boolean } = {}
): Promise<HomeRecord & { createdWorkspace: boolean }> {
  const botsRoot = deps.botsRoot()
  const path = botHomeFolder({ folder }, botsRoot)
  const created = await deps.filesystem.reserveDirectory(path)
  if (created && !options.createIfMissing) {
    await deps.filesystem.removeTree(path)
    throw new Error('bot_home_missing')
  }
  try {
    await fill(path, folder)
    const projectGroupId = botsProjectGroupId(store, botsRoot)
    const target = normalizeRuntimePathForComparison(path)
    const existing = store
      .getFolderWorkspaces()
      .find(
        (workspace) =>
          workspace.projectGroupId === projectGroupId &&
          normalizeRuntimePathForComparison(workspace.folderPath) === target
      )
    if (existing) {
      return { folder, folderWorkspaceId: existing.id, createdWorkspace: false }
    }
    const workspace = await deps.createFolderWorkspace(
      botsHomeCreateInput(store, botsRoot, { name, folderPath: path, agent })
    )
    return { folder, folderWorkspaceId: workspace.id, createdWorkspace: true }
  } catch (error) {
    if (created) {
      await deps.filesystem.removeTree(path)
    }
    throw error
  }
}

/** Resolves `<bots root>/group-<slug>` only when it is a direct child under `botsRoot`. */
export function resolveBotGroupHomeFolder(botsRoot: string, folder: string): string | null {
  if (!folder.startsWith('group-') || /[/\\\0]/.test(folder) || folder === '..') {
    return null
  }
  const root = resolve(botsRoot)
  const target = resolve(root, folder)
  return relative(root, target) === folder &&
    normalizeRuntimePathForComparison(dirname(target)) === normalizeRuntimePathForComparison(root)
    ? target
    : null
}

/** Removes `<bots root>/group-<slug>` on disk after containment, non-bot, and surviving-reference checks. */
export async function removeBotGroupHomeFolder(
  deps: Pick<BotControllerDependencies, 'botsRoot' | 'filesystem' | 'getStore'>,
  folder: string,
  excludeWorkspaceId?: string
): Promise<boolean> {
  const target = resolveBotGroupHomeFolder(deps.botsRoot(), folder)
  const store = target ? (deps.getStore?.() ?? null) : null
  if (
    !target ||
    !store?.getFolderWorkspaces ||
    !store.getRepos ||
    (await deps.filesystem.readText(join(target, 'bot.json'))) !== null
  ) {
    return false
  }
  const isUsed = (p?: string) => (p ? isPathInsideOrEqual(target, p) : false)
  const referenced =
    store
      .getFolderWorkspaces()
      .some((f) => f.id !== excludeWorkspaceId && !f.connectionId && isUsed(f.folderPath)) ||
    store.getRepos().some((r) => !r.connectionId && isUsed(r.path))
  if (referenced) {
    return false
  }
  await deps.filesystem.removeTree(target).catch((error: unknown) => {
    if (errnoCodeOrUnknown(error) !== 'ENOENT') {
      throw error
    }
  })
  return true
}

/** Removes a group's folder workspace and its `<bots root>/group-<slug>` directory without taking the bot queue. */
export async function removeBotGroupHome(
  runtime: {
    deleteFolderWorkspace: (id: string, options?: { allowBotHome?: boolean }) => Promise<unknown>
    requireStore?: () => RuntimeStore
    getStore?: () => RuntimeStore | null
    botHomeDeps?: Pick<BotControllerDependencies, 'botsRoot' | 'filesystem'> & {
      getStore?: () => RuntimeStore | null
    }
  },
  home: { folderWorkspaceId: string; folder?: string }
): Promise<void> {
  await runtime.deleteFolderWorkspace(home.folderWorkspaceId, { allowBotHome: true })
  if (!home.folder) {
    return
  }
  const d = runtime.botHomeDeps
  const getStore =
    d?.getStore ??
    (() => {
      try {
        return runtime.getStore ? runtime.getStore() : (runtime.requireStore?.() ?? null)
      } catch {
        return null
      }
    })
  const deps = {
    botsRoot: d?.botsRoot ?? botsRootFolder,
    filesystem: d?.filesystem ?? localBotHomeFilesystem,
    getStore
  }
  await removeBotGroupHomeFolder(deps, home.folder, home.folderWorkspaceId).catch((err: unknown) =>
    console.warn('[bot-groups] could not remove group home folder', err)
  )
}
