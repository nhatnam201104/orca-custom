import type { BotChatTreeChat, BotChatTreeWorker } from '../../../../../shared/bots/bot-chat-tree'
import { buildBotChatTreeOrchestrationGraph } from './orchestration-canvas-presentation'
import { FIXED_NOW } from './orchestration-canvas-fixtures'

const MINUTE = 60_000
const HOUR = 3_600_000

export const CHAT_TREE_BOT = { id: 'bot-lead', name: 'Lauren Tan', agent: 'claude' } as const

function worker(
  overrides: Partial<BotChatTreeWorker> &
    Pick<BotChatTreeWorker, 'key' | 'title' | 'state' | 'startedAt'>
): BotChatTreeWorker {
  return {
    createdAt: overrides.startedAt,
    lastActivityAt: overrides.startedAt,
    progressNote: null,
    model: null,
    depth: 1,
    ...overrides
  }
}

function chat(
  chatId: string,
  title: string,
  origin: BotChatTreeChat['origin'],
  running: BotChatTreeWorker[],
  finished: BotChatTreeWorker[]
): BotChatTreeChat {
  return {
    chatId,
    title,
    origin,
    live: 'idle',
    lastActiveAt: FIXED_NOW - MINUTE,
    unread: false,
    closed: false,
    running: running.map((entry) => ({ creatorSessionId: chatId, ...entry })),
    runningTotal: running.length,
    finished: finished.map((entry) => ({ creatorSessionId: chatId, ...entry })),
    finishedTotal: finished.length,
    failedTotal: finished.filter((entry) => entry.state === 'failed').length
  }
}

export const CHAT_TREE_FIXTURE_CHATS: BotChatTreeChat[] = [
  chat(
    'c1',
    'MSW bug and tree UI',
    'home',
    [],
    [
      worker({
        key: 'worker:w1',
        dispatchId: 'w1',
        title: 'Investigate the MSW bug',
        state: 'done',
        agent: 'claude',
        model: 'sonnet-5.5',
        phase: 'spec',
        itemRef: 'MSW agent bug',
        progressNote: '2 causes: msw blocked on purpose + msw-acp not on PATH',
        summary: 'Root cause and a fix sketch',
        startedAt: FIXED_NOW - 20 * MINUTE,
        settledAt: FIXED_NOW - 9 * MINUTE
      }),
      worker({
        key: 'worker:w2',
        dispatchId: 'w2',
        title: 'Write the tree UI spec',
        state: 'done',
        agent: 'claude',
        model: 'sonnet-5.5',
        phase: 'approve',
        itemRef: 'Orchestration tree UI',
        progressNote: 'Spec v0 done',
        summary: 'Spec v0',
        startedAt: FIXED_NOW - 19 * MINUTE,
        settledAt: FIXED_NOW - 17 * MINUTE
      })
    ]
  ),
  chat(
    'c2',
    'ProjectSale #22 product page',
    'side',
    [],
    [
      worker({
        key: 'worker:a1',
        dispatchId: 'a1',
        title: 'Code /products/:slug',
        state: 'done',
        agent: 'zcode',
        model: 'GLM',
        phase: 'code',
        itemRef: '#22 Detail page',
        progressNote: '328/328 tests green',
        summary: '328/328 tests green',
        startedAt: FIXED_NOW - 20 * HOUR,
        settledAt: FIXED_NOW - 18 * HOUR
      }),
      worker({
        key: 'worker:r1',
        dispatchId: 'r1',
        title: 'Review round 1',
        state: 'failed',
        agent: 'antigravity',
        model: 'carbon',
        phase: 'review',
        creatorDispatchId: 'a1',
        depth: 2,
        reviewOfDispatchId: 'a1',
        reviewVerdict: 'fail',
        progressNote: 'FAIL: missing key={product.id}; an empty option breaks the schema',
        summary: 'FAIL: 2 blockers',
        startedAt: FIXED_NOW - 19 * HOUR,
        settledAt: FIXED_NOW - 19 * HOUR + 10 * MINUTE
      }),
      worker({
        key: 'worker:r2',
        dispatchId: 'r2',
        title: 'Review round 2',
        state: 'done',
        agent: 'antigravity',
        model: 'carbon',
        phase: 'review',
        creatorDispatchId: 'a1',
        depth: 2,
        reviewOfDispatchId: 'a1',
        reviewVerdict: 'pass',
        progressNote: 'PASS: blockers fixed',
        summary: 'PASS',
        startedAt: FIXED_NOW - 18 * HOUR,
        settledAt: FIXED_NOW - 18 * HOUR + 11 * MINUTE
      }),
      worker({
        key: 'worker:a2',
        dispatchId: 'a2',
        title: 'Rebase, push and open the PR',
        state: 'done',
        agent: 'zcode',
        model: 'GLM',
        phase: 'pr',
        creatorDispatchId: 'a1',
        depth: 2,
        itemRef: '#22 Detail page',
        prUrl: 'https://github.com/stablyai/orca/pull/48',
        progressNote: 'PR #48 open, CI green',
        summary: 'PR #48 open',
        startedAt: FIXED_NOW - 18 * HOUR + 15 * MINUTE,
        settledAt: FIXED_NOW - 18 * HOUR + 28 * MINUTE
      })
    ]
  ),
  chat(
    'c3',
    'Upwork profile',
    'side',
    [
      worker({
        key: 'worker:u2',
        dispatchId: 'u2',
        title: 'Pick 5 jobs to apply for',
        state: 'needs-you',
        agent: 'zcode',
        model: 'GLM',
        phase: 'code',
        progressNote: 'Filtered 23 jobs',
        pendingQuestion: true,
        startedAt: FIXED_NOW - 10 * MINUTE,
        lastActivityAt: FIXED_NOW - 2 * MINUTE,
        worktreeId: 'wt-u2'
      }),
      worker({
        key: 'worker:u1',
        dispatchId: 'u1',
        title: 'Rewrite the profile overview',
        state: 'running',
        agent: 'antigravity',
        model: 'hydrogen',
        phase: 'code',
        progressNote: 'Writing draft 2',
        startedAt: FIXED_NOW - 5 * MINUTE,
        lastActivityAt: FIXED_NOW - 40_000,
        worktreeId: 'wt-u1'
      })
    ],
    [
      worker({
        key: 'worker:u3',
        dispatchId: 'u3',
        title: 'Capture portfolio screenshots',
        state: 'failed',
        agent: 'zcode',
        model: 'GLM',
        phase: 'code',
        progressNote: "Couldn't launch the browser",
        summary: 'Browser launch failed',
        startedAt: FIXED_NOW - 9 * MINUTE,
        settledAt: FIXED_NOW - 6 * MINUTE
      })
    ]
  )
]

export const CHAT_TREE_FIXTURE_GRAPH = buildBotChatTreeOrchestrationGraph(
  CHAT_TREE_BOT,
  CHAT_TREE_FIXTURE_CHATS
)
