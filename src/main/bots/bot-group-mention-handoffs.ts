// A member's reply that names other members as @Name wakes them under the same person's post.
import type { Nodes } from 'mdast'
import {
  BOT_GROUP_CONTEXT_MAX,
  BOT_GROUP_CROSS_BOT_REPLY_MAX,
  clipGroupEntryText,
  fitBotGroupContext,
  type BotGroupMessage,
  type BotGroupTurn
} from '../../shared/bots/bot-group'
import { botGroupReplyMentions } from '../../shared/bots/bot-group-mentions'
import { startsBotGroupRequest } from '../../shared/bots/bot-group-schema'
import { runKeyedSerializedOperation } from '../../shared/concurrency/keyed-serialized-operations'
import { deliverTurn } from './bot-group-delivery'
import { reserveGroupTurns } from './bot-group-turn-reservation'
import type { BotGroupRuntime } from './bot-group-runtime'

type MarkdownParser = { parse(value: string): Nodes }
let markdownLoader: Promise<MarkdownParser> | null = null

// GFM, as replies render: table cells end inline code at a pipe.
function loadMarkdownParser(): Promise<MarkdownParser> {
  markdownLoader ??= Promise.all([import('unified'), import('remark-parse'), import('remark-gfm')])
    .then(([{ unified }, { default: remarkParse }, { default: remarkGfm }]) =>
      unified().use(remarkParse).use(remarkGfm)
    )
    .catch((error: unknown) => {
      markdownLoader = null
      throw error
    })
  return markdownLoader
}

/** `reply` with its Markdown code (fenced, indented, inline) and block quotes blanked in place,
 *  lines and offsets kept; text with no `@` has nothing to blank. */
export async function blankMarkdownCode(reply: string): Promise<string> {
  if (!reply.includes('@')) {
    return reply
  }
  const markdown = await loadMarkdownParser()
  const ranges: [number, number][] = []
  const pending: Nodes[] = [markdown.parse(reply)]
  for (let node = pending.pop(); node; node = pending.pop()) {
    const { start, end } = node.position ?? {}
    const masked = node.type === 'code' || node.type === 'inlineCode' || node.type === 'blockquote'
    if (masked && start?.offset !== undefined && end?.offset !== undefined) {
      ranges.push([start.offset, end.offset])
    } else if ('children' in node) {
      for (const child of node.children) {
        pending.push(child)
      }
    }
  }
  // Masked nodes never nest (their children are not walked), so one pass in source order builds it.
  const parts: string[] = []
  let cursor = 0
  for (const [start, end] of ranges.toSorted((left, right) => left[0] - right[0])) {
    // One space per UTF-16 unit, so masked offsets index the original reply.
    const blank = reply
      .slice(start, end)
      .split('\n')
      .map((line) => ' '.repeat(line.length))
      .join('\n')
    parts.push(reply.slice(cursor, start), blank)
    cursor = end
  }
  parts.push(reply.slice(cursor))
  return parts.join('')
}

/** A finished member turn's reply: whole, as mentions read it, and as saved for room history. */
export const MAX_GROUP_HANDOFF_DEPTH = 4
export const MAX_GROUP_TURNS_PER_ROOT = 10

export type GroupMemberReply = { full: string; text: string }

/** Wakes each member `reply` names, on a line of its own under the post `message` serves; mail
 *  turns (peer replies, worker reports) follow mentions too, and a person's Stop ends the chain. */
export async function handOffGroupMentions(
  groups: BotGroupRuntime,
  message: BotGroupMessage,
  turn: BotGroupTurn,
  reply: GroupMemberReply,
  isCurrent: () => boolean
): Promise<void> {
  const rootRequestId = message.rootRequestId ?? message.id
  const rootSequence = message.rootSequence ?? message.sequence
  const { groupId, threadId } = message
  const woken = await runKeyedSerializedOperation(groups.queues, groupId, async () => {
    if (!isCurrent()) {
      return []
    }
    // A turn's hand-offs are reserved once; a replayed end finds them marked and wakes no one.
    const speaking = groups.store
      .message(message.id)
      ?.turns.find((candidate) => candidate.operationId === turn.operationId)
    const root = groups.store.message(rootRequestId)
    if (!speaking || speaking.handedOff || !root || !startsBotGroupRequest(root)) {
      return []
    }
    const room = groups.store.room(groupId, threadId)
    // A person's Stop after the post holds every member; the speaker must be the same member session.
    const active = (botId: string, sessionId?: string) =>
      room.members.some(
        (member) =>
          member.botId === botId &&
          (sessionId === undefined || member.sessionId === sessionId) &&
          (member.stoppedThroughSequence ?? 0) < rootSequence
      )
    // A member this turn already mailed (a peer request, or its answer to the requester) wakes on
    // that mail, so naming it too would start a second turn.
    const mailed = new Set(speaking.mailed)
    const requester = groups.store.message(message.id)?.requester
    if (speaking.answer !== undefined && requester) {
      mailed.add(requester.id)
    }
    const bots = groups.runtime.bots.list()
    const currentDepth = root.handoffs ?? 0
    const rootMessages = groups.store
      .roomMessages(groupId, threadId, Number.MAX_SAFE_INTEGER)
      .filter((entry) => entry.id === rootRequestId || entry.rootRequestId === rootRequestId)
    const rootTurnsCount = rootMessages.reduce((sum, entry) => sum + entry.turns.length, 0)
    if (currentDepth >= MAX_GROUP_HANDOFF_DEPTH || rootTurnsCount >= MAX_GROUP_TURNS_PER_ROOT) {
      markHandedOff(groups, message.id, turn.operationId, [])
      return []
    }
    const seenEdges = new Set<string>()
    for (const entry of rootMessages) {
      if (entry.mentioned && entry.requester) {
        for (const t of entry.turns) {
          seenEdges.add(`${entry.requester.id}->${t.botId}`)
        }
      }
    }
    const remainingTurnBudget = Math.max(0, MAX_GROUP_TURNS_PER_ROOT - rootTurnsCount)
    const named = active(turn.botId, turn.sessionId)
      ? botGroupReplyMentions(await blankMarkdownCode(reply.full), room, bots, turn.botId)
          .filter(
            ({ id }) =>
              active(id) &&
              !mailed.has(id) &&
              !seenEdges.has(`${turn.botId}->${id}`) &&
              bots.some((bot) => bot.id === id && !bot.paused)
          )
          .slice(0, remainingTurnBudget)
      : []
    if (!isCurrent()) {
      return []
    }
    const targets = named.map(({ id }) => id)
    if (targets.length === 0) {
      // Saved empty too: a replay after a named member resumes or joins still wakes no one.
      markHandedOff(groups, message.id, turn.operationId, [])
      return []
    }
    const { turns, contexts } = await reserveGroupTurns(
      groups,
      room,
      threadId,
      bots,
      targets,
      undefined,
      isCurrent
    )
    if (!isCurrent()) {
      return []
    }
    // Each woken member sees the part of the reply that named it, however long the reply or late
    // its history was taken.
    for (const woken of turns) {
      const start = named.find(({ id }) => id === woken.botId)?.start ?? 0
      const context = contexts.get(woken.operationId)
      if (context !== undefined) {
        contexts.set(woken.operationId, withNamingReply(context, turn, reply, start))
      }
    }
    const place = { groupId, ...(threadId ? { threadId } : {}), rootRequestId, rootSequence }
    const speaker = { kind: 'bot' as const, id: turn.botId, name: turn.botName }
    const stored: BotGroupMessage[] = []
    // The marker and each woken line with its owed delivery commit together.
    groups.store.transaction(() => {
      markHandedOff(groups, message.id, turn.operationId, targets)
      const latestRoot = groups.store.message(rootRequestId)
      if (latestRoot) {
        groups.store.update({ ...latestRoot, handoffs: (latestRoot.handoffs ?? 0) + 1 })
      }
      for (const woken of turns) {
        stored.push(
          groups.store.append(
            {
              ...place,
              id: `handoff:${turn.operationId}:${woken.botId}`,
              author: speaker,
              // Room history for the other members; the room line renders from `requester`.
              text: `${turn.botName} asked ${woken.botName}`,
              createdAt: Date.now(),
              requester: { id: turn.botId, name: turn.botName },
              mentioned: true,
              turns: [woken]
            },
            contexts
          )
        )
      }
    })
    groups.changed(groupId)
    return stored
  })
  for (const line of woken) {
    for (const wokenTurn of line.turns) {
      void deliverTurn(groups, line, wokenTurn)
    }
  }
}

/** Records that a member's turn sent a peer request to `botId`; a send from no room turn has none. */
export function noteGroupTurnMailed(
  groups: BotGroupRuntime,
  operationId: string | undefined,
  botId: string
): void {
  const message = operationId ? groups.store.operationMessage(operationId) : null
  if (!message) {
    return
  }
  groups.store.update({
    ...message,
    turns: message.turns.map((turn) =>
      turn.operationId === operationId && !turn.mailed?.includes(botId)
        ? { ...turn, mailed: [...(turn.mailed ?? []), botId] }
        : turn
    )
  })
}

function markHandedOff(
  groups: BotGroupRuntime,
  messageId: string,
  operationId: string,
  handedOff: string[]
): void {
  const source = groups.store.message(messageId)
  if (source) {
    groups.store.update({
      ...source,
      turns: source.turns.map((turn) =>
        turn.operationId === operationId ? { ...turn, handedOff } : turn
      )
    })
  }
}

/** Around a mention past the saved tail of a long reply: what a woken member is asked to do. */
const EXCERPT_BEFORE = 1_000
const EXCERPT_AFTER = 3_000

function splitGroupContextEntries(context: string): unknown[] {
  const trimmed = context.trim()
  if (!trimmed) {
    return []
  }
  if (trimmed === '[]' || trimmed.startsWith('[{')) {
    try {
      const parsed: unknown = JSON.parse(trimmed)
      if (Array.isArray(parsed)) {
        return parsed
      }
    } catch {
      // Fall through to linear splitting.
    }
  }
  return trimmed.split(/\n(?=\[[^\]]+\]: )/)
}

/** `context` holding the speaker's reply where it names this member: the saved reply when the
 *  mention is in it, else an excerpt around the mention, bounded to fit room-history budget. */
function withNamingReply(
  context: string,
  speaker: BotGroupTurn,
  reply: GroupMemberReply,
  mentionAt: number
): string {
  const entries = splitGroupContextEntries(context)
  const savedFrom = reply.full.length - reply.text.length
  const inSaved = mentionAt >= savedFrom
  const source = inSaved ? reply.text : reply.full
  const at = inSaved ? mentionAt - savedFrom : mentionAt
  let before = inSaved ? at : EXCERPT_BEFORE
  let after = inSaved ? source.length - at : EXCERPT_AFTER
  const maxEntryText = Math.min(
    BOT_GROUP_CROSS_BOT_REPLY_MAX,
    Math.max(256, BOT_GROUP_CONTEXT_MAX - 128)
  )
  let text = clipGroupEntryText(excerpt(source, at, before, after), maxEntryText)
  const entryLine = `[${speaker.botName}]: ${text}`
  if (entryLine.length > BOT_GROUP_CONTEXT_MAX) {
    before = Math.floor(before / 2)
    after = Math.floor(after / 2)
    text = clipGroupEntryText(excerpt(source, at, before, after), BOT_GROUP_CONTEXT_MAX - 64)
  }
  const finalLine = `[${speaker.botName}]: ${text}`
  const existingIdx = entries.findIndex(
    (entry) => typeof entry === 'string' && entry.includes(speaker.botName) && entry.includes(text)
  )
  return existingIdx === -1
    ? fitBotGroupContext([...entries, finalLine], 1)
    : fitBotGroupContext(entries, entries.length - existingIdx)
}

/** `source` from `before` units ahead of `at` to `after` units past it, marked where cut. */
function excerpt(source: string, at: number, before: number, after: number): string {
  const from = Math.max(0, at - before)
  const to = Math.min(source.length, at + after)
  return `${from > 0 ? '…' : ''}${source.slice(from, to)}${to < source.length ? '…' : ''}`
}
