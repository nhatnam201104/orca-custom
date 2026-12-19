import { randomUUID } from 'node:crypto'
import { BotFailureError } from '../../shared/bots/bot-failure-copy'
import type { BotGroupMember, BotGroupTurn } from '../../shared/bots/bot-group'
import type { Bot } from '../../shared/bot-types'
import type { StructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-host'
import { requireStructuredHost, startBotSession } from './bot-chat-session'
import type { BotGroupRuntime } from './bot-group-runtime'
import { closeMemberChat } from './bot-mail-chat'

/** Reserves lazy group member session identities without eagerly spawning native sessions. */
export function reserveMembers(bots: readonly Bot[]): BotGroupMember[] {
  return bots.map((bot) => ({
    botId: bot.id,
    sessionId: `bot-group-member-${randomUUID()}`
  }))
}

/** One background native session per bot; if any fails to start, the others close. */
export async function startMembers(
  groups: BotGroupRuntime,
  bots: readonly Bot[]
): Promise<BotGroupMember[]> {
  const started = await Promise.allSettled(
    bots.map(async (bot) => ({
      botId: bot.id,
      sessionId: await startBotSession(groups.runtime, bot, {
        sessionId: `bot-group-member-${randomUUID()}`,
        background: true
      })
    }))
  )
  const members = started.flatMap((result) => (result.status === 'fulfilled' ? [result.value] : []))
  const failed = started.find((result) => result.status === 'rejected')
  if (failed) {
    await closeSessions(groups, members)
    throw failed.reason
  }
  return members
}

export async function closeSessions(
  groups: BotGroupRuntime,
  sessions: readonly BotGroupMember[]
): Promise<void> {
  // Settled, so one session that will not close never leaves the others open.
  await Promise.allSettled(sessions.map((member) => closeMemberChat(groups.runtime, member)))
}

/** Lazily creates the member's native background session on its first actual turn delivery. */
export async function ensureGroupMemberSessionStarted(
  groups: BotGroupRuntime,
  host: Partial<Pick<StructuredAgentSessionHost, 'deps'>>,
  turn: Pick<BotGroupTurn, 'botId' | 'sessionId'>
): Promise<void> {
  const store = host.deps?.store
  if (!store?.getRecord || store.getRecord(turn.sessionId)) {
    return
  }
  const bot = groups.runtime.bots.list().find((entry) => entry.id === turn.botId)
  if (!bot) {
    throw new BotFailureError('groupBotGone')
  }
  await startBotSession(groups.runtime, bot, {
    sessionId: turn.sessionId,
    background: true
  })
}

/** Purges persisted session records for deleted room sessions so no orphaned rows remain. */
export async function purgeGroupMemberSessions(
  groups: BotGroupRuntime,
  sessionIds: readonly string[]
): Promise<void> {
  const host = await requireStructuredHost(groups.runtime).catch(() => null)
  if (!host) {
    return
  }
  for (const sessionId of sessionIds) {
    if (!host.deps.store.getRecord(sessionId)) {
      continue
    }
    await host.deps.store
      .forgetChat({ chatId: sessionId, sessionIds: [sessionId], conversations: [] })
      .catch(() => undefined)
  }
}
