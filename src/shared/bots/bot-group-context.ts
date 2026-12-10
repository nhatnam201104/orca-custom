import { remoteAnswerLines, remoteMemberAsked } from './bot-group-remote-context'
import type { BotGroupMember, BotGroupMessage } from './bot-group-schema'

/** Max chars of a single peer reply/post embedded inside quoted room history. */
export const BOT_GROUP_CROSS_BOT_REPLY_MAX = 2_000
/** Max chars of optional rolling room summary prepended when older room history is truncated. */
export const BOT_GROUP_SUMMARY_MAX_CHARS = 1_200
/** The serialized room history a member turn quotes, at most. */
export const BOT_GROUP_CONTEXT_MAX = 10_000

/** Head+tail clip preserving start and end of a long group post or reply. */
export function clipGroupEntryText(text: string, maxChars: number): string {
  if (text.length <= maxChars) {
    return text
  }
  if (maxChars <= 0) {
    return ''
  }
  const omitted = text.length - maxChars
  const marker = `\n… [truncated ${omitted} chars] …\n`
  if (maxChars <= marker.length + 16) {
    return text.slice(0, maxChars)
  }
  const keep = maxChars - marker.length
  const head = Math.ceil(keep * 0.6)
  const tail = keep - head
  return `${text.slice(0, head)}${marker}${tail > 0 ? text.slice(-tail) : ''}`
}

function formatGroupEntryLine(entry: unknown): string {
  if (typeof entry === 'string') {
    return entry
  }
  if (typeof entry === 'object' && entry !== null) {
    const author: unknown = Reflect.get(entry, 'author')
    const text: unknown = Reflect.get(entry, 'text')
    const id: unknown = Reflect.get(entry, 'id')
    const images: unknown = Reflect.get(entry, 'images')
    if (typeof author === 'object' && author !== null && typeof text === 'string') {
      const kind: unknown = Reflect.get(author, 'kind')
      const name: unknown = Reflect.get(author, 'name')
      const label = kind === 'owner' ? 'Owner' : typeof name === 'string' ? name : 'Bot'
      const idTag = typeof id === 'string' && id ? ` | msg:${id}` : ''
      const imagesTag =
        Array.isArray(images) && images.length > 0
          ? ` [images: ${images
              .map((img) => {
                const imgName: unknown =
                  typeof img === 'object' && img !== null ? Reflect.get(img, 'name') : undefined
                return typeof imgName === 'string' ? imgName : 'image'
              })
              .join(', ')}]`
          : ''
      return `[${label}${idTag}]: ${text}${imagesTag}`
    }
  }
  return JSON.stringify(entry)
}

/** What a member has not seen: posts and replies since it was last asked (all, if new), newest kept
 *  under the cap in compact linear form. Local replies are keyed by operation; remote answers ride on their post. */
export function botGroupContext(
  messages: readonly BotGroupMessage[],
  completed: ReadonlyMap<string, string>,
  member: Pick<BotGroupMember, 'botId' | 'sessionId'> | { remoteKey: string }
): string {
  const local = 'sessionId' in member ? member : null
  const remoteKey = 'remoteKey' in member ? member.remoteKey : null
  // Any non-revoked turn (including mailbox/error turns) advances the member's seen horizon
  // so settled turns are never replayed indefinitely.
  const seen = messages.findLastIndex((message) =>
    local
      ? message.turns.some((turn) => turn.sessionId === local.sessionId && !turn.revoked)
      : remoteMemberAsked(message, remoteKey)
  )
  const lines = messages.slice(Math.max(seen, 0)).flatMap((message, index) => [
    ...(seen !== -1 && index === 0
      ? []
      : [
          {
            id: message.id,
            author: message.author,
            text: clipGroupEntryText(message.text, BOT_GROUP_CROSS_BOT_REPLY_MAX),
            ...(message.images?.length
              ? { images: message.images.map(({ name, path }) => ({ name, path })) }
              : {})
          }
        ]),
    ...message.turns.flatMap((turn) => {
      const text = completed.get(turn.operationId)
      return text && turn.botId !== local?.botId
        ? [
            {
              author: { kind: 'bot' as const, id: turn.botId, name: turn.botName },
              text: clipGroupEntryText(text, BOT_GROUP_CROSS_BOT_REPLY_MAX)
            }
          ]
        : []
    }),
    ...remoteAnswerLines(message, remoteKey).map((line) => ({
      ...line,
      text: clipGroupEntryText(line.text, BOT_GROUP_CROSS_BOT_REPLY_MAX)
    }))
  ])
  return fitBotGroupContext(lines)
}

/** Room history lines rendered in compact linear form under the context budget: oldest go first
 *  (folded into a bounded rolling summary when space allows), never the last `kept` lines, and a
 *  single oversized entry is head+tail clipped rather than returning an empty placeholder. */
export function fitBotGroupContext(lines: readonly unknown[], kept = 0): string {
  const formatted = lines.map(formatGroupEntryLine).filter(Boolean)
  if (formatted.length === 0) {
    return ''
  }
  let start = 0
  const minKeep = Math.max(kept, 1)
  while (
    start < formatted.length - minKeep &&
    formatted.slice(start).join('\n').length > BOT_GROUP_CONTEXT_MAX
  ) {
    start += 1
  }
  const visible = formatted.slice(start)
  let body = visible.join('\n')
  if (start > 0) {
    const dropped = formatted.slice(0, start)
    const preview = dropped
      .slice(-4)
      .map((line) => line.split('\n')[0]?.slice(0, 120) ?? '')
      .filter(Boolean)
      .join(' | ')
    const rawSummary = `[Earlier room summary (${start} ${start === 1 ? 'entry' : 'entries'} omitted): ${preview}]`
    const summary = clipGroupEntryText(rawSummary, BOT_GROUP_SUMMARY_MAX_CHARS)
    if (body.length === 0) {
      return clipGroupEntryText(summary, BOT_GROUP_CONTEXT_MAX)
    }
    if (summary.length + 1 + body.length <= BOT_GROUP_CONTEXT_MAX) {
      return `${summary}\n${body}`
    }
  }
  if (body.length > BOT_GROUP_CONTEXT_MAX) {
    // Even if kept lines alone exceed the cap, clip them cleanly rather than dropping everything.
    body = clipGroupEntryText(body, BOT_GROUP_CONTEXT_MAX)
  }
  return body
}
