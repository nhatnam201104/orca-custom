// Recreates a bot group Cloud Sync restored: same id, name, home folder and reply mode, with
// fresh member sessions. Its old sessions, threads and history never travel.
import type { Bot } from '../../shared/bot-types'
import type { BotGroup, BotGroupReplyMode } from '../../shared/bots/bot-group'
import { runKeyedSerializedOperation } from '../../shared/concurrency/keyed-serialized-operations'
import { closeSessions, requireGroupBots, startMembers } from './bot-group-membership'
import type { BotGroupRuntime } from './bot-group-runtime'

export type RestoreBotGroupInput = {
  id: string
  name: string
  /** The home folder the group had where it was synced from. */
  folder: string
  memberBotIds: readonly string[]
  replyMode: BotGroupReplyMode
}

/** The synced default when it is still a member here, else the first member. */
function restoredReplyMode(replyMode: BotGroupReplyMode, bots: readonly Bot[]): BotGroupReplyMode {
  if (replyMode.kind !== 'bot') {
    return replyMode
  }
  return bots.some((bot) => bot.id === replyMode.botId)
    ? replyMode
    : { kind: 'bot', botId: bots[0].id }
}

export function restoreBotGroup(
  groups: BotGroupRuntime,
  input: RestoreBotGroupInput
): Promise<BotGroup> {
  return runKeyedSerializedOperation(groups.queues, input.id, async () => {
    if (groups.store.list().some((group) => group.id === input.id)) {
      throw new Error('bot_group_id_taken')
    }
    const bots = requireGroupBots(groups, input.memberBotIds)
    if (bots.length === 0) {
      throw new Error('bot_group_members_missing')
    }
    const folder = input.folder.toLowerCase()
    // Another group's home is never shared; the controller then makes a fresh one.
    const preferred = groups.store.list().some((group) => group.folder.toLowerCase() === folder)
      ? null
      : input.folder
    const members = await startMembers(groups, bots)
    let home: { folder: string; folderWorkspaceId: string } | null = null
    try {
      home = await groups.runtime.bots.attachGroupHome(preferred, input.name, bots[0].agent)
      const group: BotGroup = {
        id: input.id,
        name: input.name,
        hostId: 'local',
        revision: 1,
        ...home,
        members,
        replyMode: restoredReplyMode(input.replyMode, bots),
        createdAt: Date.now()
      }
      groups.store.put(group)
      groups.changed()
      return groups.named(group)
    } catch (error) {
      await closeSessions(groups, members)
      if (home) {
        await groups.runtime.deleteFolderWorkspace(home.folderWorkspaceId)
      }
      throw error
    }
  })
}
