// A running bot chat hears of outside memory changes and receipts its own committed writes.
import type { AgentJournalMessageItem } from '../../shared/agent-session/journal/agent-session-journal-types'
import type { BotTurnContextPersistedState } from '../../shared/agent-session/lifecycle/agent-session-record'
import {
  type BotMemoryTopics,
  botTurnFingerprint as fingerprint,
  readBotMemoryTopics
} from './bot-turn-memory-update'
import type { BotRecentChatsSection } from './bot-recent-chats'
import type { BotTurnNoteRead } from './bot-active-work'
import {
  type BotTurnLinkedSkills,
  linkedProjectsKey,
  NO_BOT_TURN_LINKED_SKILLS,
  relinkedSkills
} from './bot-turn-linked-skills'
import type { BotTurnContext, BotFirstRun, Held } from './bot-turn-context-types'
import type { StructuredAgentSessionTurnContextPlan as TurnPlan } from '../native-chat/agent-session-wire/structured-agent-session-turn-context'
import { botLaunchedInstructions, withBotRulesUpdate } from './bot-turn-rules-update'
import {
  type BotTurnGiven as Given,
  clearedBotTurnFiles,
  createBotTurnEndWait,
  launchedBotTurnGiven
} from './bot-turn-given'
import { launchUpdateBotTurnContext, planBotTurnContext } from './bot-turn-context-plan'
export { BOT_GROUP_MEMORY_DELTA_MAX_CHARS } from './bot-turn-context-plan'
import { NO_BOT_CHAT_JOURNAL } from './bot-turn-rows'
import { endBotTurnMemory } from './bot-turn-end-memory'
import { botRulesBlock } from './bot-preamble'
import type { BotHomeFilesystem } from './bot-home'
import { type BotMemoryRecord, createBotMemoryRecord } from './bot-memory-record'

export { BOT_MEMORY_UPDATED_NOTE } from '../../shared/bots/bot-memory-updated-note'

export type { BotTurnContext, BotFirstRun } from './bot-turn-context-types'

const NO_FIRST_RUN: BotFirstRun = { active: () => false, turnReplied: () => null }

export type BotTurnContextPersistence = {
  save: (sessionId: string, state: BotTurnContextPersistedState) => void
}

export function createBotTurnContext(
  fs: Pick<BotHomeFilesystem, 'readText' | 'replaceText' | 'writeText'> &
    Partial<Pick<BotHomeFilesystem, 'listNames' | 'statFile' | 'makeDirectory' | 'fileMissing'>>,
  /** A new bot's first run in a session: its rules ride each turn there, until the owner's turn ends. */
  firstRun: BotFirstRun = NO_FIRST_RUN,
  /** Any conversation's rows, so a turn end hears of outside turns still running beside it. */
  chats = NO_BOT_CHAT_JOURNAL,
  /** Which worker a turn's conversation handed its code work to. */
  workNote: (
    sessionId: string,
    message: AgentJournalMessageItem
  ) => Promise<string | null> = async () => null,
  /** Each bot's MEMORY.md as Orca last recorded it, which Forget also updates. */
  record: Pick<
    BotMemoryRecord,
    'started' | 'version' | 'changedBesides' | 'removedSince' | 'after' | 'noted' | 'history'
  > = createBotMemoryRecord(fs),
  linkedSkills: BotTurnLinkedSkills = NO_BOT_TURN_LINKED_SKILLS,
  /** What the bot's other chats did lately, as this turn's message may hear of it. */
  recentChats: (
    botId: string,
    sessionId: string
  ) => Promise<BotRecentChatsSection | null> = async () => null,
  /** Idle work for this chat and, outside automation runs, its owner-question reminders. */
  unansweredQuestionNote: BotTurnNoteRead = async () => null,
  /** Current metadata, so a rename also reaches an already-running chat. */
  currentBotName: (botId: string) => string | null = () => null,
  turnEndWaitMs?: number,
  /** Persists latest context fingerprints across host restarts. */
  persistence?: BotTurnContextPersistence
): BotTurnContext {
  const readTopics = (folder: string): Promise<BotMemoryTopics> => readBotMemoryTopics(fs, folder)
  // Per session, in memory: after a host restart, `launched` says what the relaunched agent read.
  const given = new Map<string, Given>()
  const compactions = new Map<string, number>()
  const compactionGeneration = (sessionId: string) => compactions.get(sessionId) ?? 0
  const turnEnd = createBotTurnEndWait(given, turnEndWaitMs)
  const firstRunEnd = createBotTurnEndWait(given, turnEndWaitMs)
  const storedAfterTurn = async (sessionId: string) => {
    await Promise.all([turnEnd.stored(sessionId), firstRunEnd.stored(sessionId)])
    return given.get(sessionId)
  }
  const persistState = (sessionId: string, entry: Given, compacted = false): void => {
    persistence?.save(sessionId, {
      soul: entry.soul,
      memory: entry.memory,
      skills: entry.skills,
      recentChats: entry.recentChats,
      compacted,
      updatedAt: Date.now()
    })
  }
  const update = (sessionId: string, fields: Partial<Omit<Given, 'botId' | 'folder'>>): void => {
    const entry = given.get(sessionId)
    if (entry) {
      given.set(sessionId, { ...entry, ...fields })
    }
  }
  const markTurnActive = (
    sessionId: string,
    extra?: Partial<Omit<Given, 'botId' | 'folder'>>
  ): void => {
    const entry = given.get(sessionId)
    if (entry) {
      update(sessionId, { ...extra, turnEpoch: entry.turnEpoch + 1, turnActive: true })
    }
  }
  /** A project linked or unlinked since launch makes the list the agent should have now. */
  const relinked = async (sessionId: string, entry: Given): Promise<Given> => {
    const next = await relinkedSkills(linkedSkills, sessionId, entry)
    if (next) {
      update(sessionId, next)
    }
    return given.get(sessionId) ?? entry
  }
  /** Orca's Tools and Rules, under the bot's current name, go first, where they outrank memory. */
  const withOrcaRules = (sessionId: string, entry: Given, held: Held, plan: TurnPlan | null) => {
    const known = {
      ...entry.orcaRules,
      ...(entry.orcaRules.agent
        ? { block: botRulesBlock(entry.orcaRules.agent, entry.orcaRules.scope) }
        : {}),
      name: currentBotName(entry.botId) ?? entry.orcaRules.name
    }
    return withBotRulesUpdate(known, held, plan, (orcaRules) => update(sessionId, { orcaRules }))
  }
  const markCompacted = (sessionId: string): void => {
    compactions.set(sessionId, (compactions.get(sessionId) ?? 0) + 1)
    const entry = given.get(sessionId)
    if (!entry) {
      return
    }
    update(sessionId, { ...clearedBotTurnFiles(entry), skills: null })
    const cleared = given.get(sessionId)
    if (cleared) {
      persistState(sessionId, cleared, true)
    }
  }
  return {
    launched: (
      sessionId,
      botId,
      folder,
      files,
      delivered,
      orcaRules,
      resumed,
      recordedKeys,
      persisted
    ) => {
      if (!resumed) {
        turnEnd.clear(sessionId)
        firstRunEnd.clear(sessionId)
      }
      record.started(botId, files.memory)
      const created = launchedBotTurnGiven({
        botId,
        folder,
        files,
        delivered,
        memoryRecord: record.version(botId),
        skillProjects: linkedProjectsKey(
          linkedSkills.launchScanned(sessionId),
          linkedSkills.launchDisabledSkills?.(sessionId)
        ),
        orcaRules,
        prior: given.get(sessionId),
        resumed,
        recordedKeys,
        persisted
      })
      given.set(sessionId, created)
      if (delivered) {
        persistState(sessionId, created, false)
      }
      // A resumed conversation keeps the memory/ it saw, so its first turn tells what changed since.
      // Otherwise what memory/ held at launch is what the agent can have read; a turn before this lands
      // takes it.
      if (given.get(sessionId)?.topics) {
        return
      }
      void readTopics(folder).then((topics) => {
        if (given.get(sessionId)?.topics === null) {
          update(sessionId, { topics })
        }
      })
    },
    linkedSkillsLaunched: (sessionId, section, delivered) => {
      const nextKey = fingerprint(section)
      const current = given.get(sessionId)
      const alreadyKnown = !delivered && current?.skills === nextKey
      update(sessionId, {
        skillsNow: section,
        skills: delivered || alreadyKnown ? nextKey : null
      })
    },
    launchedInstructions: (sessionId) => {
      const entry = given.get(sessionId)
      return entry
        ? { ...botLaunchedInstructions(entry.orcaRules), botContextKeys: entry.launchedHomeKeys }
        : null
    },
    compacted: markCompacted,
    markCompacted,
    compactionGeneration,
    // A worker's report or an attachment starts turns too; outside changes to the bot's files and the
    // skills replacement must not wait for a person's words.
    launchUpdate: async (sessionId, message, held) => {
      const stored = await storedAfterTurn(sessionId)
      if (!stored) {
        return null
      }
      return launchUpdateBotTurnContext({
        sessionId,
        message,
        held,
        stored,
        fs,
        firstRun,
        record,
        unansweredQuestionNote,
        readTopics,
        relinked,
        compactionGeneration,
        currentGiven: (id) => given.get(id),
        update,
        persistState,
        withOrcaRules
      })
    },
    plan: async (sessionId, message, held, clientMessageId) => {
      const stored = await storedAfterTurn(sessionId)
      if (!stored) {
        return null
      }
      return planBotTurnContext({
        sessionId,
        message,
        held,
        clientMessageId,
        stored,
        fs,
        firstRun,
        workNote,
        record,
        recentChats,
        unansweredQuestionNote,
        readTopics,
        relinked,
        compactionGeneration,
        currentGiven: (id) => given.get(id),
        update,
        persistState,
        withOrcaRules
      })
    },
    handedOver: (sessionId) =>
      markTurnActive(sessionId, { memoryAtStart: null, topicsAtStart: null, receiptAtStart: null }),
    turnRunning: (sessionId) => markTurnActive(sessionId),
    turnReplied: (sessionId, turnId, readItems) => {
      const entry = given.get(sessionId)
      const done = entry?.firstRunRulesGiven
        ? firstRun.turnReplied(entry.botId, sessionId, turnId, readItems)
        : null
      if (done) {
        firstRunEnd.track(sessionId, done)
      }
    },
    turnEnded: (sessionId, turnId, readItems, writeNote, _ended, recordBotContextKeys) => {
      const memory = { fs, chats, record, given, update, readTopics, compactionGeneration }
      const done = endBotTurnMemory(
        memory,
        sessionId,
        turnId,
        readItems,
        writeNote,
        recordBotContextKeys
      )
      if (done) {
        const persisted = done.then((result) => {
          const latest = given.get(sessionId)
          if (latest) {
            persistState(sessionId, latest, false)
          }
          return result
        })
        turnEnd.track(sessionId, persisted)
      }
    }
  }
}
