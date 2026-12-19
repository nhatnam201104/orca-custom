// The parse a client applies to a host's bots.chatTree, salvaging so a newer host's state, origin or
// note drops a row or a field, not the whole tree.
import * as z from 'zod'
import {
  hostUnionArms,
  openEnum,
  salvagedOptional,
  salvagingArray,
  salvagingRecord
} from '../validation/zod-salvage'
import {
  workerFactsDefaults,
  type BotChatOrigin,
  type BotChatTreeChat,
  type BotChatTreeRead,
  type BotChatTreeWorker,
  type BotChatTreeWorkerFacts
} from './bot-chat-tree'
import type { BotChatSearchResult } from './bot-chat-search'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { ORCHESTRATION_WORKER_PHASES } from '../orchestration/workers/worker-phase'
import { ORCHESTRATION_WORKER_REVIEW_VERDICTS } from '../orchestration/workers/worker-review-verdict'

type WorkerFactsOnTheWire = {
  startedAt: number
  settledAt?: number
  depth?: number
  createdAt?: number
  lastActivityAt?: number
  progressNote?: string | null
  model?: string | null
}

function withWorkerFacts<W extends WorkerFactsOnTheWire>(worker: W): W & BotChatTreeWorkerFacts {
  const defaults = workerFactsDefaults(worker.startedAt, worker.settledAt)
  return {
    ...worker,
    depth: worker.depth ?? defaults.depth,
    createdAt: worker.createdAt ?? defaults.createdAt,
    lastActivityAt: worker.lastActivityAt ?? defaults.lastActivityAt,
    progressNote: worker.progressNote ?? defaults.progressNote,
    model: worker.model ?? defaults.model
  }
}

const WORKER_STATES = hostUnionArms<BotChatTreeWorker['state']>({
  running: true,
  'needs-you': true,
  'asking-bot': true,
  unreachable: true,
  done: true,
  failed: true
})

const WORKER_NOTES = hostUnionArms<NonNullable<BotChatTreeWorker['note']>>({
  'handed-over': true,
  'from-closed-chat': true,
  'automation-terminal': true
})

const ORIGINS = hostUnionArms<BotChatOrigin>({
  home: true,
  slack: true,
  linear: true,
  github: true,
  discord: true,
  telegram: true,
  lark: true,
  imessage: true,
  automation: true,
  side: true
})

const LIVE = hostUnionArms<BotChatTreeChat['live']>({
  replying: true,
  'needs-you': true,
  idle: true
})

const whoseSchema = () =>
  z.union([z.literal('owner'), z.looseObject({ accountId: z.string(), name: z.string() })])

const workerSchema = lazyZodSchema(() =>
  z
    .looseObject({
      key: z.string(),
      title: z.string(),
      branch: salvagedOptional('branch', z.string()),
      state: z.enum(WORKER_STATES),
      startedAt: z.number(),
      settledAt: salvagedOptional('settledAt', z.number()),
      settledUndated: salvagedOptional('settledUndated', z.literal(true)),
      worktreeId: salvagedOptional('worktreeId', z.string()),
      placedWorktreeId: salvagedOptional('placedWorktreeId', z.string()),
      paneKey: salvagedOptional('paneKey', z.string()),
      note: salvagedOptional('note', z.enum(WORKER_NOTES)),
      waitsOnBackground: salvagedOptional('waitsOnBackground', z.literal(true)),
      idle: salvagedOptional('idle', z.literal(true)),
      dispatchId: salvagedOptional('dispatchId', z.string()),
      hostId: salvagedOptional('hostId', z.string()),
      agent: salvagedOptional('agent', z.string()),
      summary: salvagedOptional('summary', z.string()),
      whose: salvagedOptional('whose', whoseSchema()),
      createdAt: salvagedOptional('createdAt', z.number()),
      assigneeSessionId: salvagedOptional('assigneeSessionId', z.string().nullable()),
      creatorDispatchId: salvagedOptional('creatorDispatchId', z.string().nullable()),
      creatorSessionId: salvagedOptional('creatorSessionId', z.string().nullable()),
      depth: salvagedOptional('depth', z.number()),
      phase: salvagedOptional('phase', z.enum(ORCHESTRATION_WORKER_PHASES).nullable()),
      reviewOfDispatchId: salvagedOptional('reviewOfDispatchId', z.string().nullable()),
      reviewVerdict: salvagedOptional(
        'reviewVerdict',
        z.enum(ORCHESTRATION_WORKER_REVIEW_VERDICTS).nullable()
      ),
      followUpOf: salvagedOptional('followUpOf', z.string().nullable()),
      retryOf: salvagedOptional('retryOf', z.string().nullable()),
      progressNote: salvagedOptional('progressNote', z.string().nullable()),
      lastActivityAt: salvagedOptional('lastActivityAt', z.number()),
      pendingQuestion: salvagedOptional('pendingQuestion', z.boolean()),
      itemRef: salvagedOptional('itemRef', z.string().nullable()),
      prUrl: salvagedOptional('prUrl', z.string().nullable()),
      model: salvagedOptional('model', z.string().nullable())
    })
    .transform(withWorkerFacts)
)

const chatSchema = lazyZodSchema(() =>
  z.looseObject({
    chatId: z.string(),
    title: z.string(),
    // A newer origin draws as a side chat.
    origin: openEnum(ORIGINS, 'side'),
    originLabel: salvagedOptional('originLabel', z.string()),
    live: openEnum(LIVE, 'idle'),
    lastActiveAt: z.number(),
    unread: z.boolean(),
    turnDone: salvagedOptional('turnDone', z.looseObject({ paneKey: z.string(), at: z.number() })),
    closed: z.boolean(),
    closedAt: salvagedOptional('closedAt', z.number()),
    tab: salvagedOptional('tab', z.boolean()),
    unseen: salvagedOptional('unseen', z.boolean()),
    run: salvagedOptional(
      'run',
      z.looseObject({
        automationId: z.string(),
        runId: z.string(),
        worktreeId: z.string().optional(),
        paneKey: z.string().optional()
      })
    ),
    preview: salvagedOptional('preview', z.string()),
    person: salvagedOptional('person', z.looseObject({ accountId: z.string(), name: z.string() })),
    workPeople: salvagedOptional('workPeople', z.array(whoseSchema())),
    running: salvagingArray(workerSchema),
    runningTotal: z.number(),
    finished: salvagingArray(workerSchema),
    finishedTotal: z.number(),
    failedTotal: z.number()
  })
)

export const BotChatTreeReadSchema: z.ZodType<BotChatTreeRead, unknown> = z.looseObject({
  chats: salvagingArray(chatSchema),
  workspaceChats: salvagingRecord(z.string(), z.string()),
  workspaceChatsByHost: salvagedOptional(
    'workspaceChatsByHost',
    salvagingRecord(z.string(), z.string())
  )
})

/** `bots.chats.search`'s answer; a newer host's chat shape drops a row, not the answer. */
export const BotChatSearchResultSchema: z.ZodType<BotChatSearchResult, unknown> = z.looseObject({
  chats: salvagingArray(chatSchema),
  matches: salvagingArray(
    z.looseObject({ chatId: z.string(), workerKeys: z.array(z.string()).nullable() })
  ),
  more: z.number()
})
