// Push exports the bot-groups manifest first; sync-down registers what it restored afterwards.
import type { BotGroup } from '../../shared/bots/bot-group'
import type {
  PostRestoreRegistrationResult,
  PostRestoreResolutions
} from '../../shared/cloud-sync/cloud-sync-bot-groups-schema'
import type {
  ApplyResult,
  PreferMode,
  PushPlan,
  SyncDownPlan
} from '../../shared/cloud-sync/cloud-sync-types'
import {
  restoreBotGroupsFromManifest,
  writeBotGroupsManifestFile,
  type BotGroupsHost
} from './cloud-sync-bot-groups'
import { registerRestoredBots, type RestoredBotRegistrar } from './cloud-sync-bot-registration'
import { runPush, runSyncDown, type SyncContext } from './cloud-sync-operations'

export type PostRestoreHosts = {
  readonly bots: RestoredBotRegistrar
  readonly groups: BotGroupsHost
}

/** Writes the clean manifest of the live groups so the next scan picks it up; true when written. */
export function exportBotGroupsBeforeScan(
  botsRoot: string,
  groupsStore: { list(): BotGroup[] }
): Promise<boolean> {
  return writeBotGroupsManifestFile(botsRoot, groupsStore.list())
}

export async function preparePushWithBotGroups(
  context: SyncContext,
  groupsStore: { list(): BotGroup[] },
  prune = false
): Promise<PushPlan> {
  await exportBotGroupsBeforeScan(context.roots.botsRoot, groupsStore)
  return runPush(context, prune)
}

/** Registers restored bots, then recreates groups with any renamed bot ids remapped. Re-run with
 *  the user's resolutions to settle reported conflicts without downloading again. */
export async function reconcileRestoredBotsAndGroups(
  hosts: PostRestoreHosts,
  botsRoot: string,
  resolutions: PostRestoreResolutions = {}
): Promise<PostRestoreRegistrationResult> {
  const bots = await registerRestoredBots(hosts.bots, botsRoot, { resolutions: resolutions.bots })
  const groups = await restoreBotGroupsFromManifest(hosts.groups, botsRoot, {
    idRemap: bots.idRemap,
    resolutions: resolutions.groups
  })
  return { bots, groups }
}

export async function runSyncDownAndRegister(
  context: SyncContext,
  hosts: PostRestoreHosts,
  options: { prefer?: PreferMode; operation?: string; resolutions?: PostRestoreResolutions } = {}
): Promise<{
  plan: SyncDownPlan
  result: ApplyResult
  registration: PostRestoreRegistrationResult
}> {
  const { plan, result } = await runSyncDown(context, options.prefer, options.operation)
  const registration = await reconcileRestoredBotsAndGroups(
    hosts,
    context.roots.botsRoot,
    options.resolutions
  )
  return { plan, result, registration }
}
