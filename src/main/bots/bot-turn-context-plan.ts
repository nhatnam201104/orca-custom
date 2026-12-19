import type { AgentJournalMessageItem } from '../../shared/agent-session/journal/agent-session-journal-types'
import { isBotGroupMemberSession } from '../../shared/bots/bot-group'
import type { StructuredAgentSessionTurnContextPlan as TurnPlan } from '../native-chat/agent-session-wire/structured-agent-session-turn-context'
import { type BotTurnNote, type BotTurnNoteRead, withNoteGiven } from './bot-active-work'
import type { BotHomeFilesystem } from './bot-home'
import type { BotMemoryRecord } from './bot-memory-record'
import { readBotHomeFiles } from './bot-preamble'
import type { BotRecentChatsSection } from './bot-recent-chats'
import type { BotFirstRun, Held } from './bot-turn-context-types'
import { botTurnFirstRunRules, carriesBotFirstRunRules } from './bot-turn-first-run'
import {
  type BotTurnGiven as Given,
  botTurnHomeUpdate,
  rewoundBotTurnFiles
} from './bot-turn-given'
import { linkedSkillsUpdate as skillsUpdate } from './bot-turn-linked-skills'
import {
  type BotMemoryTopics,
  botMemoryTopicsKey,
  botTurnFingerprint as fingerprint
} from './bot-turn-memory-update'

export const BOT_GROUP_MEMORY_DELTA_MAX_CHARS = 1_000

const noteContextKeys = (note: BotTurnNote | null) => ({
  ...(note?.idleKey ? { idleItems: note.idleKey } : {}),
  ...(note?.turns ? { personTurns: note.turns } : {})
})

function trimGroupHomeUpdates(
  updates: readonly (string | null)[],
  groupMember: boolean
): (string | null)[] {
  if (!groupMember) {
    return [...updates]
  }
  const [soulNow, rawMemoryNow] = updates
  const memoryNow =
    rawMemoryNow && rawMemoryNow.length > BOT_GROUP_MEMORY_DELTA_MAX_CHARS
      ? `${rawMemoryNow.slice(0, BOT_GROUP_MEMORY_DELTA_MAX_CHARS)}\n… (truncated for group turn)`
      : rawMemoryNow
  // Group members omit memory/ topic diffs to avoid cross-chat bloat.
  return [soulNow ?? null, memoryNow ?? null, null]
}

export async function launchUpdateBotTurnContext(deps: {
  sessionId: string
  message: AgentJournalMessageItem
  held: Held
  stored: Given
  fs: Pick<BotHomeFilesystem, 'readText'> & Partial<Pick<BotHomeFilesystem, 'fileMissing'>>
  firstRun: BotFirstRun
  record: Pick<BotMemoryRecord, 'version'>
  unansweredQuestionNote: BotTurnNoteRead
  readTopics: (folder: string) => Promise<BotMemoryTopics>
  relinked: (sessionId: string, entry: Given) => Promise<Given>
  compactionGeneration: (sessionId: string) => number
  currentGiven: (sessionId: string) => Given | undefined
  update: (sessionId: string, fields: Partial<Omit<Given, 'botId' | 'folder'>>) => void
  persistState: (sessionId: string, entry: Given, compacted?: boolean) => void
  withOrcaRules: (
    sessionId: string,
    entry: Given,
    held: Held,
    plan: TurnPlan | null
  ) => TurnPlan | null
}): Promise<TurnPlan | null> {
  const { sessionId, message, held, stored, fs } = deps
  const groupMember = isBotGroupMemberSession(sessionId)
  const gen = deps.compactionGeneration(sessionId)
  deps.update(sessionId, rewoundBotTurnFiles(stored, held))
  const recorded = deps.currentGiven(sessionId) ?? stored
  const receiptVersion = deps.record.version(stored.botId)
  const [entry, files, topics, unanswered] = await Promise.all([
    groupMember ? Promise.resolve(recorded) : deps.relinked(sessionId, recorded),
    readBotHomeFiles(fs, stored.folder),
    deps.readTopics(stored.folder),
    groupMember
      ? Promise.resolve(null)
      : deps
          .unansweredQuestionNote(sessionId, stored.botId, message, undefined, recorded)
          .catch(() => null)
  ])
  deps.update(sessionId, {
    memoryAtStart: fingerprint(files.memory),
    receiptAtStart: { memory: files.memory, topics, version: receiptVersion },
    topicsAtStart: botMemoryTopicsKey(topics),
    ...(entry.topics ? {} : { topics })
  })
  const home = botTurnHomeUpdate(entry, files, topics, receiptVersion, false)
  const homeUpdates = trimGroupHomeUpdates(home.updates, groupMember)
  const rules =
    !groupMember && carriesBotFirstRunRules(message)
      ? await botTurnFirstRunRules(fs, deps.firstRun, sessionId, entry, files.soul)
      : null
  const skillsNow = groupMember ? null : skillsUpdate(entry)
  const text = [rules, ...homeUpdates, skillsNow?.text, unanswered?.text].filter(Boolean)
  const noteKeys = noteContextKeys(unanswered)
  const botContextKeys =
    home.contextKeys || Object.keys(noteKeys).length > 0
      ? { ...home.contextKeys, ...noteKeys }
      : undefined
  const taken = withNoteGiven(unanswered, () => {
    if (deps.compactionGeneration(sessionId) !== gen) {
      return
    }
    deps.update(sessionId, {
      ...home.given(),
      ...(rules ? { firstRunRulesGiven: true } : {}),
      ...(skillsNow ? { skills: skillsNow.skills } : {}),
      ...noteKeys
    })
    const latest = deps.currentGiven(sessionId)
    if (latest) {
      deps.persistState(sessionId, latest, false)
    }
  })
  const plan =
    text.length === 0 && !unanswered
      ? null
      : {
          text: text.join('\n\n'),
          ...(home.note ? { note: home.note } : {}),
          ...(botContextKeys ? { botContextKeys } : {}),
          given: taken
        }
  return deps.withOrcaRules(sessionId, entry, held, plan)
}

export async function planBotTurnContext(deps: {
  sessionId: string
  message: AgentJournalMessageItem
  held: Held
  clientMessageId?: string
  stored: Given
  fs: Pick<BotHomeFilesystem, 'readText'> & Partial<Pick<BotHomeFilesystem, 'fileMissing'>>
  firstRun: BotFirstRun
  workNote: (sessionId: string, message: AgentJournalMessageItem) => Promise<string | null>
  record: Pick<BotMemoryRecord, 'version'>
  recentChats: (botId: string, sessionId: string) => Promise<BotRecentChatsSection | null>
  unansweredQuestionNote: BotTurnNoteRead
  readTopics: (folder: string) => Promise<BotMemoryTopics>
  relinked: (sessionId: string, entry: Given) => Promise<Given>
  compactionGeneration: (sessionId: string) => number
  currentGiven: (sessionId: string) => Given | undefined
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
  const gen = deps.compactionGeneration(sessionId)
  deps.update(sessionId, rewoundBotTurnFiles(stored, held))
  const recorded = deps.currentGiven(sessionId) ?? stored
  const receiptVersion = deps.record.version(stored.botId)
  const [entry, files, work, topics, recent, unanswered] = await Promise.all([
    groupMember ? Promise.resolve(recorded) : deps.relinked(sessionId, recorded),
    readBotHomeFiles(fs, stored.folder),
    deps.workNote(sessionId, message).catch(() => null),
    deps.readTopics(stored.folder),
    groupMember
      ? Promise.resolve(null)
      : deps.recentChats(stored.botId, sessionId).catch(() => null),
    groupMember
      ? Promise.resolve(null)
      : deps
          .unansweredQuestionNote(sessionId, stored.botId, message, clientMessageId, recorded)
          .catch(() => null)
  ])
  deps.update(sessionId, {
    memoryAtStart: fingerprint(files.memory),
    receiptAtStart: { memory: files.memory, topics, version: receiptVersion },
    topicsAtStart: botMemoryTopicsKey(topics),
    ...(entry.topics ? {} : { topics })
  })
  const home = botTurnHomeUpdate(entry, files, topics, receiptVersion, true)
  const homeUpdates = trimGroupHomeUpdates(home.updates, groupMember)
  const skillsNow = groupMember ? null : skillsUpdate(entry)
  const rules =
    !groupMember && carriesBotFirstRunRules(message)
      ? await botTurnFirstRunRules(fs, deps.firstRun, sessionId, entry, files.soul)
      : null
  const recentKey = recent ? fingerprint(recent.key) : null
  const others = recent && recentKey !== entry.recentChats ? recent.text : null
  const nextRecent = recentKey && recentKey !== entry.recentChats ? { recentChats: recentKey } : {}
  const noteKeys = noteContextKeys(unanswered)
  const botContextKeys =
    home.contextKeys || Object.keys(nextRecent).length > 0 || Object.keys(noteKeys).length > 0
      ? { ...home.contextKeys, ...nextRecent, ...noteKeys }
      : undefined
  const workNotes = [work, unanswered?.text].filter(Boolean)
  const updates = [...homeUpdates, skillsNow?.text, others].filter(Boolean)
  if (updates.length === 0 && !rules && workNotes.length === 0 && !unanswered) {
    return deps.withOrcaRules(sessionId, entry, held, null)
  }
  return deps.withOrcaRules(sessionId, entry, held, {
    text: [...(rules ? [rules] : []), ...updates, ...workNotes].join('\n\n'),
    ...(home.note ? { note: home.note } : {}),
    ...(botContextKeys ? { botContextKeys } : {}),
    given: withNoteGiven(unanswered, () => {
      if (deps.compactionGeneration(sessionId) !== gen) {
        return
      }
      deps.update(sessionId, {
        ...home.given(),
        ...(rules ? { firstRunRulesGiven: true } : {}),
        ...(recentKey ? { recentChats: recentKey } : {}),
        ...(skillsNow ? { skills: skillsNow.skills } : {}),
        ...noteKeys
      })
      const latest = deps.currentGiven(sessionId)
      if (latest) {
        deps.persistState(sessionId, latest, false)
      }
    })
  })
}
