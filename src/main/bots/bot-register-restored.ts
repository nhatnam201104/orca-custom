// Registers a bot whose home Cloud Sync restored to disk: its record is rebuilt from bot.json, its
// home keeps the restored SOUL.md and MEMORY.md, and its folder workspace joins the hidden Bots group.
import { join } from 'node:path'
import { BotSchema, isBotAgent, type Bot } from '../../shared/bot-types'
import { botFolderName } from '../../shared/bots/bot-folder-name'
import { migrateRetiredBotAgent } from '../../shared/bots/bot-retired-agents'
import { normalizeRuntimePathForComparison } from '../../shared/file-access/cross-platform-path'
import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host/execution-host'
import type { BotControllerDependencies } from './bot-controller'
import { type BotStore, persistBotStore, requireBotStore } from './bot-controller-store'
import { assertBotNameFree } from './bot-free-name'
import { assertBotOwnsHome, botHomeFolder, generatedBotHomeFiles, writeBotHome } from './bot-home'
import { attachExistingBotsHome, makeBotsHome } from './bot-home-workspace'

export type RegisterRestoredBotInput = {
  /** The restored home's folder name under the bots root. */
  folder: string
  id: string
  name: string
  /** bot.json as restored; only its look, members and skill projects are kept. */
  restored: Readonly<Record<string, unknown>>
  /** The id the restored bot.json names, when the bot is registered under a fresh one (a rename). */
  previousId?: string
}

type RegisterDeps = Pick<
  BotControllerDependencies,
  'botsRoot' | 'filesystem' | 'createFolderWorkspace' | 'notifyBotsWritten'
>

const HOME_FOLDER = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

const LOOK_FIELDS = [
  'avatarColor',
  'avatarOutfit',
  'generatedOverMascot',
  'avatarRevision',
  'avatarRevisionEpoch'
] as const

function restoredAgent(value: unknown): Bot['agent'] {
  const migrated = migrateRetiredBotAgent({ agent: value })
  const agent =
    typeof migrated === 'object' && migrated !== null && 'agent' in migrated
      ? migrated.agent
      : undefined
  return typeof agent === 'string' && isBotAgent(agent) ? agent : 'claude'
}

/** The bot's record with a restored bot's safe defaults; optional fields that fail the schema are dropped. */
export function restoredBotRecord(
  input: RegisterRestoredBotInput,
  folderWorkspaceId: string,
  now: number
): Bot {
  const { restored } = input
  const base = {
    id: input.id,
    name: input.name,
    hostId: LOCAL_EXECUTION_HOST_ID,
    folder: input.folder,
    folderWorkspaceId,
    agent: restoredAgent(restored.agent),
    avatar: typeof restored.avatar === 'string' ? restored.avatar : null,
    paused: false,
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    members: [],
    slack: null,
    linear: null,
    github: null,
    chatSessionId: null,
    createdAt: now,
    updatedAt: now
  }
  const look = Object.fromEntries(
    LOOK_FIELDS.filter((field) => restored[field] !== undefined).map((field) => [
      field,
      restored[field]
    ])
  )
  const extras = {
    ...(Array.isArray(restored.members) ? { members: restored.members } : {}),
    ...(Array.isArray(restored.skillProjects) ? { skillProjects: restored.skillProjects } : {})
  }
  for (const candidate of [{ ...base, ...look, ...extras }, { ...base, ...look }, base]) {
    const parsed = BotSchema.safeParse(candidate)
    if (parsed.success) {
      return parsed.data
    }
  }
  throw new Error('bot_record_invalid')
}

/** Refuses an id, name or folder a registered bot already holds; run inside the controller's queue. */
function assertRestoredBotFree(store: BotStore, input: RegisterRestoredBotInput): void {
  const bots = store.getBots()
  if (bots.some((bot) => bot.id === input.id)) {
    throw new Error('bot_id_taken')
  }
  assertBotNameFree(bots, input.name, null)
  const folder = input.folder.toLowerCase()
  if (bots.some((bot) => bot.folder.toLowerCase() === folder)) {
    throw new Error('bot_folder_taken')
  }
}

/** A renamed bot takes over bot.json in its own restored folder, which no registered bot owns. */
async function claimRestoredHome(
  deps: RegisterDeps,
  input: RegisterRestoredBotInput,
  draft: Bot
): Promise<void> {
  if (!input.previousId || input.previousId === input.id) {
    return
  }
  const home = botHomeFolder({ folder: input.folder }, deps.botsRoot())
  await assertBotOwnsHome(deps.filesystem, home, input.previousId)
  const botJson = generatedBotHomeFiles(draft).find((file) => file.path === 'bot.json')
  if (botJson) {
    await deps.filesystem.writeText(join(home, 'bot.json'), botJson.text)
  }
}

export async function registerRestoredBot(
  deps: RegisterDeps,
  store: BotStore,
  input: RegisterRestoredBotInput
): Promise<Bot> {
  if (!HOME_FOLDER.test(input.folder)) {
    throw new Error('bot_folder_invalid')
  }
  assertRestoredBotFree(store, input)
  const draft = restoredBotRecord(input, 'pending', Date.now())
  await claimRestoredHome(deps, input, draft)
  const home = await attachExistingBotsHome(
    deps,
    store,
    input.folder,
    draft.name,
    draft.agent,
    (path, folder) => writeBotHome(deps.filesystem, path, { ...draft, folder })
  )
  if (store.getBots().some((bot) => bot.folderWorkspaceId === home.folderWorkspaceId)) {
    throw new Error('bot_folder_taken')
  }
  const bot: Bot = { ...draft, folderWorkspaceId: home.folderWorkspaceId }
  store.saveBot(bot)
  await persistBotStore(store)
  deps.notifyBotsWritten(true)
  return bot
}

/** A restored group's home: its own synced folder when nothing else holds it, else a fresh one. */
export async function attachRestoredGroupHome(
  deps: RegisterDeps,
  store: BotStore,
  preferredFolder: string | null,
  name: string,
  agent: Bot['agent']
): Promise<{ folder: string; folderWorkspaceId: string }> {
  if (preferredFolder === null) {
    return makeBotsHome(deps, store, `group-${botFolderName(name)}`, name, agent)
  }
  const botsRoot = deps.botsRoot()
  const path = normalizeRuntimePathForComparison(
    botHomeFolder({ folder: preferredFolder }, botsRoot)
  )
  const folder = preferredFolder.toLowerCase()
  const claimed =
    !preferredFolder.startsWith('group-') ||
    !HOME_FOLDER.test(preferredFolder) ||
    store.getBots().some((bot) => bot.folder.toLowerCase() === folder) ||
    store
      .getFolderWorkspaces()
      .some((workspace) => normalizeRuntimePathForComparison(workspace.folderPath) === path) ||
    (await deps.filesystem.readText(join(botsRoot, preferredFolder, 'bot.json'))) !== null
  if (claimed) {
    return makeBotsHome(deps, store, `group-${botFolderName(name)}`, name, agent)
  }
  const { folder: attached, folderWorkspaceId } = await attachExistingBotsHome(
    deps,
    store,
    preferredFolder,
    name,
    agent,
    undefined,
    { createIfMissing: true }
  )
  return { folder: attached, folderWorkspaceId }
}

/** Runs work in BotController's queue with its dependencies. */
type ControllerQueue = <T>(work: (deps: BotControllerDependencies) => Promise<T>) => Promise<T>

/** BotController's `registerRestored`. */
export function restoredBotRegistrar(queue: ControllerQueue) {
  return (input: RegisterRestoredBotInput): Promise<Bot> =>
    queue((deps) => registerRestoredBot(deps, requireBotStore(deps.getStore()), input))
}

/** BotController's `attachGroupHome`; null asks for a fresh home. */
export function restoredGroupHomes(queue: ControllerQueue) {
  return (
    preferredFolder: string | null,
    name: string,
    agent: Bot['agent']
  ): Promise<{ folder: string; folderWorkspaceId: string }> =>
    queue((deps) =>
      attachRestoredGroupHome(deps, requireBotStore(deps.getStore()), preferredFolder, name, agent)
    )
}
