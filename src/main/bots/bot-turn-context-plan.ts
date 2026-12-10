import { join } from 'node:path'
import type { AgentJournalMessageItem } from '../../shared/agent-session/journal/agent-session-journal-types'
import { isBotGroupMemberSession } from '../../shared/bots/bot-group'
import { botContextNoteBody, type BotContextChange } from '../../shared/bots/bot-context-note'
import type { StructuredAgentSessionTurnContextPlan as TurnPlan } from '../native-chat/agent-session-wire/structured-agent-session-turn-context'
import { type BotTurnNoteRead, withNoteGiven } from './bot-active-work'
import type { BotHomeFilesystem } from './bot-home'
import type { BotMemoryRecord } from './bot-memory-record'
import { readBotHomeFiles } from './bot-preamble'
import type { BotRecentChatsSection } from './bot-recent-chats'
import type { BotFirstRun, Held } from './bot-turn-context-types'
import type { BotTurnGiven as Given } from './bot-turn-given'
import { linkedSkillsUpdate as skillsUpdate } from './bot-turn-linked-skills'
import {
  type BotMemoryTopics,
  botMemoryKnown,
  botMemoryTopicsKey,
  botMemoryTopicsUpdateText,
  botMemoryUpdateText,
  botSoulUpdateText,
  botTurnFingerprint as fingerprint
} from './bot-turn-memory-update'

export const BOT_GROUP_MEMORY_DELTA_MAX_CHARS = 1_000

export async function launchUpdateBotTurnContext(deps: {
  sessionId: string
  held: Held
  stored: Given
  fs: Pick<BotHomeFilesystem, 'readText'>
  firstRun: BotFirstRun
  record: Pick<BotMemoryRecord, 'version'>
  unansweredQuestionNote: BotTurnNoteRead
  readTopics: (folder: string) => Promise<BotMemoryTopics>
  relinked: (sessionId: string, entry: Given) => Promise<Given>
  update: (sessionId: string, fields: Partial<Omit<Given, 'botId' | 'folder'>>) => void
  withOrcaRules: (
    sessionId: string,
    entry: Given,
    held: Held,
    plan: TurnPlan | null
  ) => TurnPlan | null
}): Promise<TurnPlan | null> {
  const { sessionId, held, stored, fs } = deps
  const groupMember = isBotGroupMemberSession(sessionId)
  const receiptVersion = deps.record.version(stored.botId)
  const [entry, memory, topics, unanswered] = await Promise.all([
    groupMember ? Promise.resolve(stored) : deps.relinked(sessionId, stored),
    fs.readText(join(stored.folder, 'MEMORY.md')),
    deps.readTopics(stored.folder),
    groupMember
      ? Promise.resolve(null)
      : deps.unansweredQuestionNote(sessionId, stored.botId).catch(() => null)
  ])
  deps.update(sessionId, {
    memoryAtStart: fingerprint(memory),
    receiptAtStart: { memory, topics, version: receiptVersion },
    topicsAtStart: botMemoryTopicsKey(topics),
    ...(entry.topics ? {} : { topics })
  })
  const rules = groupMember ? null : deps.firstRun.rules(stored.botId, sessionId)
  const skillsNow = groupMember ? null : skillsUpdate(entry)
  const text = [rules, skillsNow?.text, unanswered?.text].filter(Boolean)
  const taken = withNoteGiven(unanswered, () =>
    skillsNow ? deps.update(sessionId, { skills: skillsNow.skills }) : undefined
  )
  const plan = text.length === 0 ? null : { text: text.join('\n\n'), given: taken }
  return deps.withOrcaRules(sessionId, entry, held, plan)
}

export async function planBotTurnContext(deps: {
  sessionId: string
  message: AgentJournalMessageItem
  held: Held
  clientMessageId?: string
  stored: Given
  fs: Pick<BotHomeFilesystem, 'readText'>
  firstRun: BotFirstRun
  workNote: (sessionId: string, message: AgentJournalMessageItem) => Promise<string | null>
  record: Pick<BotMemoryRecord, 'version'>
  recentChats: (botId: string, sessionId: string) => Promise<BotRecentChatsSection | null>
  unansweredQuestionNote: BotTurnNoteRead
  readTopics: (folder: string) => Promise<BotMemoryTopics>
  relinked: (sessionId: string, entry: Given) => Promise<Given>
  update: (sessionId: string, fields: Partial<Omit<Given, 'botId' | 'folder'>>) => void
  persistState: (sessionId: string, entry: Given, compacted?: boolean) => void
  withOrcaRules: (
    sessionId: string,
    entry: Given,
    held: Held,
    plan: TurnPlan | null
  ) => TurnPlan | null
}): Promise<TurnPlan | null> {
  const { sessionId, message, held, clientMessageId, stored, fs } = deps
  const groupMember = isBotGroupMemberSession(sessionId)
  const receiptVersion = deps.record.version(stored.botId)
  const [entry, files, work, topics, recent, unanswered] = await Promise.all([
    groupMember ? Promise.resolve(stored) : deps.relinked(sessionId, stored),
    readBotHomeFiles(fs, stored.folder),
    deps.workNote(sessionId, message).catch(() => null),
    deps.readTopics(stored.folder),
    groupMember
      ? Promise.resolve(null)
      : deps.recentChats(stored.botId, sessionId).catch(() => null),
    groupMember
      ? Promise.resolve(null)
      : deps.unansweredQuestionNote(sessionId, stored.botId, clientMessageId).catch(() => null)
  ])
  const soul = fingerprint(files.soul)
  const memory = fingerprint(files.memory)
  const memoryRecord = deps.record.version(entry.botId)
  deps.update(sessionId, {
    memoryAtStart: memory,
    receiptAtStart: { memory: files.memory, topics, version: receiptVersion },
    topicsAtStart: botMemoryTopicsKey(topics),
    ...(entry.topics ? {} : { topics })
  })
  const skillsNow = groupMember ? null : skillsUpdate(entry)
  const rules = groupMember ? null : deps.firstRun.rules(entry.botId, sessionId)
  const rawMemoryNow =
    memory !== entry.memory ? botMemoryUpdateText(entry.memoryText, files.memory) : null
  const memoryNow =
    rawMemoryNow && groupMember && rawMemoryNow.length > BOT_GROUP_MEMORY_DELTA_MAX_CHARS
      ? `${rawMemoryNow.slice(0, BOT_GROUP_MEMORY_DELTA_MAX_CHARS)}\n… (truncated for group turn)`
      : rawMemoryNow
  const topicsNow =
    groupMember || !entry.topics ? null : botMemoryTopicsUpdateText(entry.topics, topics)
  const others = recent && recent.key !== entry.recentChats ? recent.text : null
  const changed: BotContextChange[] = [
    ...(soul !== entry.soul ? ['soul' as const] : []),
    ...(memoryNow || topicsNow ? ['memory' as const] : [])
  ]
  const workNotes = [work, unanswered?.text].filter(Boolean)
  if (changed.length === 0 && !skillsNow && !rules && !others && workNotes.length === 0) {
    return deps.withOrcaRules(sessionId, entry, held, null)
  }
  return deps.withOrcaRules(sessionId, entry, held, {
    text: [
      ...(rules ? [rules] : []),
      ...(soul !== entry.soul ? [botSoulUpdateText(files.soul)] : []),
      ...(memoryNow ? [memoryNow] : []),
      ...(topicsNow ? [topicsNow] : []),
      ...(skillsNow ? [skillsNow.text] : []),
      ...(others ? [others] : []),
      ...workNotes
    ].join('\n\n'),
    ...(changed.length > 0 ? { note: botContextNoteBody({ botId: entry.botId, changed }) } : {}),
    given: withNoteGiven(unanswered, () => {
      deps.update(sessionId, {
        soul,
        memory,
        memoryText: botMemoryKnown(entry.memoryText, files.memory),
        memoryRecord,
        topics,
        ...(recent ? { recentChats: recent.key } : {}),
        ...(skillsNow ? { skills: skillsNow.skills } : {})
      })
      deps.persistState(
        sessionId,
        {
          ...entry,
          soul,
          memory,
          memoryText: botMemoryKnown(entry.memoryText, files.memory),
          memoryRecord,
          topics,
          ...(recent ? { recentChats: recent.key } : {}),
          ...(skillsNow ? { skills: skillsNow.skills } : {})
        },
        false
      )
    })
  })
}
