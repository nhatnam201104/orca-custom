import type { Bot } from '../../shared/bot-types'
import { normalizeRuntimePathForComparison } from '../../shared/file-access/cross-platform-path'
import type { RuntimeStore } from '../runtime/construction/runtime-store-contract'
import type { BotControllerDependencies } from './bot-controller'
import { botHomeFolder, isBotsProjectGroup } from './bot-home'

type HomeStore = Required<Pick<RuntimeStore, 'getProjectGroups' | 'createProjectGroup'>>
type AttachStore = HomeStore & Required<Pick<RuntimeStore, 'getFolderWorkspaces'>>
type HomeRecord = { folder: string; folderWorkspaceId: string }
type HomeDeps = Pick<BotControllerDependencies, 'botsRoot' | 'filesystem' | 'createFolderWorkspace'>

/** Reserves `<bots root>/<slug>` (else `<slug>-2`...) and makes its folder workspace in the
 *  hidden Bots group: a bot's home, or a group's. `fill` writes into the folder first; a failure
 *  removes the freshly reserved folder, which holds nothing of the user's yet. */
export async function makeBotsHome(
  deps: HomeDeps,
  store: HomeStore,
  slug: string,
  name: string,
  agent: Bot['agent'],
  fill: (path: string, folder: string) => Promise<void> = async () => {}
): Promise<HomeRecord> {
  const botsRoot = deps.botsRoot()
  const folder = await reserveFolder(deps, botsRoot, slug)
  const path = botHomeFolder({ folder }, botsRoot)
  try {
    await fill(path, folder)
    const workspace = await deps.createFolderWorkspace({
      projectGroupId: botsGroupId(store, botsRoot),
      name,
      folderPath: path,
      createdWithAgent: agent
    })
    return { folder, folderWorkspaceId: workspace.id }
  } catch (error) {
    await deps.filesystem.removeTree(path)
    throw error
  }
}

/** Homes `<bots root>/<folder>` as it already is on disk (restored by Cloud Sync): `fill` writes
 *  into it, then its folder workspace in Bots is reused or made. Only a folder this call made
 *  itself (`createIfMissing`) is removed on failure; a restored one holds the user's files. */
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
    const projectGroupId = botsGroupId(store, botsRoot)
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
    const workspace = await deps.createFolderWorkspace({
      projectGroupId,
      name,
      folderPath: path,
      createdWithAgent: agent
    })
    return { folder, folderWorkspaceId: workspace.id, createdWorkspace: true }
  } catch (error) {
    if (created) {
      await deps.filesystem.removeTree(path)
    }
    throw error
  }
}

export function botsGroupId(store: HomeStore, botsRoot: string): string {
  const existing = store.getProjectGroups().find((group) => isBotsProjectGroup(group, botsRoot))
  return (
    existing ??
    store.createProjectGroup({
      name: 'Bots',
      parentPath: botsRoot,
      createdFrom: 'manual'
    })
  ).id
}

/** A folder already on disk may be a kept or another profile's bot, so it is never reused. */
async function reserveFolder(
  deps: Pick<BotControllerDependencies, 'filesystem'>,
  botsRoot: string,
  slug: string
): Promise<string> {
  for (let suffix = 1; ; suffix++) {
    const folder = suffix === 1 ? slug : `${slug}-${suffix}`
    if (await deps.filesystem.reserveDirectory(botHomeFolder({ folder }, botsRoot))) {
      return folder
    }
  }
}
