import { describe, expect, it } from 'vitest'
import type { BotChatTreeChat, BotChatTreeWorker } from '../../../../../shared/bots/bot-chat-tree'
import {
  botChatTreeToOrchestrationInput,
  buildBotChatTreeOrchestrationGraph,
  chatTreeWorkerAttempts,
  chatTreeWorkerForNode,
  collectChatTreeWorkerChain,
  indexChatTreeWorkers
} from './orchestration-bot-tree-adapter'

const NOW = 1_764_600_000_000
const BOT = { id: 'bot-1', name: 'Lead Bot', agent: 'claude' } as const

function worker(overrides: Partial<BotChatTreeWorker> = {}): BotChatTreeWorker {
  return {
    key: 'worker:d1',
    dispatchId: 'd1',
    title: 'Worker',
    state: 'running',
    startedAt: NOW - 5 * 60_000,
    createdAt: NOW - 6 * 60_000,
    lastActivityAt: NOW - 30_000,
    progressNote: null,
    model: null,
    depth: 1,
    ...overrides
  }
}

function chat(
  running: BotChatTreeWorker[],
  finished: BotChatTreeWorker[] = [],
  chatId = 'c1'
): BotChatTreeChat {
  return {
    chatId,
    title: 'Chat',
    origin: 'home',
    live: 'idle',
    lastActiveAt: NOW,
    unread: false,
    closed: false,
    running,
    runningTotal: running.length,
    finished,
    finishedTotal: finished.length,
    failedTotal: 0
  }
}

describe('botChatTreeToOrchestrationInput', () => {
  it('carries every S1 field onto its row as the host sent it', () => {
    const input = botChatTreeToOrchestrationInput(BOT, [
      chat([
        worker({
          state: 'needs-you',
          agent: 'zcode',
          model: 'GLM-4.6',
          createdAt: NOW - 9 * 60_000,
          lastActivityAt: NOW - 1_000,
          depth: 3,
          creatorDispatchId: 'p1',
          creatorSessionId: null,
          assigneeSessionId: 'sess-9',
          progressNote: 'Running tests',
          pendingQuestion: true,
          phase: 'review',
          reviewOfDispatchId: 'a1',
          reviewVerdict: 'fail',
          followUpOf: 'd0',
          retryOf: null,
          itemRef: 'item:42',
          prUrl: 'https://github.com/o/r/pull/7'
        })
      ])
    ])

    expect(input.rows).toHaveLength(1)
    expect(input.rows[0]).toEqual({
      dispatchId: 'd1',
      creatorDispatchId: 'p1',
      creatorSessionId: null,
      assigneeSessionId: 'sess-9',
      depth: 3,
      agent: 'zcode',
      model: 'GLM-4.6',
      state: 'asking',
      title: 'Worker',
      progressNote: 'Running tests',
      createdAt: NOW - 9 * 60_000,
      lastActivityAt: NOW - 1_000,
      phase: 'review',
      reviewOfDispatchId: 'a1',
      reviewVerdict: 'fail',
      itemRef: 'item:42',
      prUrl: 'https://github.com/o/r/pull/7',
      pendingQuestion: true,
      followUpOf: 'd0',
      retryOf: null
    })
  })

  it('keeps a real null or timestamp and never swaps in a neighbouring value', () => {
    const { rows } = botChatTreeToOrchestrationInput(BOT, [
      chat([
        worker({
          state: 'done',
          settledAt: NOW - 2_000,
          summary: '328 tests green',
          createdAt: NOW - 8 * 60_000,
          lastActivityAt: NOW - 3_000,
          depth: 0
        })
      ])
    ])

    expect(rows[0]?.progressNote).toBeNull()
    expect(rows[0]?.createdAt).toBe(NOW - 8 * 60_000)
    expect(rows[0]?.lastActivityAt).toBe(NOW - 3_000)
    expect(rows[0]?.depth).toBe(0)
    expect(rows[0]?.model).toBeNull()
    expect(rows[0]?.creatorDispatchId).toBeNull()
    expect(rows[0]?.creatorSessionId).toBeNull()
    expect(rows[0]?.assigneeSessionId).toBeNull()
    expect(rows[0]?.phase).toBeNull()
    expect(rows[0]?.reviewOfDispatchId).toBeNull()
    expect(rows[0]?.reviewVerdict).toBeNull()
    expect(rows[0]?.itemRef).toBeNull()
    expect(rows[0]?.prUrl).toBeNull()
    expect(rows[0]?.followUpOf).toBeNull()
    expect(rows[0]?.retryOf).toBeNull()
    expect(rows[0]).not.toHaveProperty('role')
  })

  it.each([
    ['running', 'working', null],
    ['asking-bot', 'working', null],
    ['needs-you', 'asking', null],
    ['unreachable', 'unverifiable', null],
    ['done', 'completed', null],
    ['failed', 'failed', null]
  ] as const)('maps %s to %s without inventing a question', (state, expected, question) => {
    const { rows } = botChatTreeToOrchestrationInput(BOT, [chat([worker({ state })])])

    expect(rows[0]?.state).toBe(expected)
    expect(rows[0]?.pendingQuestion).toBe(question)
  })

  it('passes a question on only for the owner: a worker asking its bot stays plain working', () => {
    const { rows } = botChatTreeToOrchestrationInput(BOT, [
      chat([worker({ state: 'asking-bot', pendingQuestion: true })]),
      chat(
        [
          worker({ key: 'worker:d2', dispatchId: 'd2', state: 'needs-you', pendingQuestion: false })
        ],
        [],
        'c2'
      )
    ])

    expect(rows[0]).toMatchObject({ state: 'working', pendingQuestion: null })
    expect(rows[1]).toMatchObject({ state: 'asking', pendingQuestion: false })
  })

  it('lists a row without a Dispatch under its own key and reads running and finished rows alike', () => {
    const handed = worker({ key: 'agent:handoff', state: 'done', settledAt: NOW })
    delete handed.dispatchId
    const { rows, chats, bots } = botChatTreeToOrchestrationInput(BOT, [
      chat([worker()], [handed, worker({ dispatchId: 'd3', state: 'failed', settledAt: NOW })])
    ])

    expect(rows.map((row) => [row.dispatchId, row.state])).toEqual([
      ['d1', 'working'],
      ['agent:handoff', 'completed'],
      ['d3', 'failed']
    ])
    expect(bots).toEqual([{ id: 'bot-1', name: 'Lead Bot', agent: 'claude', model: null }])
    expect(chats).toEqual([{ id: 'c1', botId: 'bot-1', title: 'Chat', liveSessionId: null }])
  })
})

describe('indexChatTreeWorkers', () => {
  it('finds every worker row by the id its graph row carries', () => {
    const running = worker()
    const finished = worker({ key: 'worker:d2', dispatchId: 'd2', state: 'done', settledAt: NOW })
    const index = indexChatTreeWorkers([chat([running], [finished])])

    expect(index.get('d1')).toBe(running)
    expect(index.get('d2')).toBe(finished)
    expect(index.size).toBe(2)
  })
})

describe('collectChatTreeWorkerChain', () => {
  it('walks follow-ups and retries from the tip back to the root and returns them root first', () => {
    const root = worker({ dispatchId: 'd1' })
    const followUp = worker({ key: 'worker:d2', dispatchId: 'd2', followUpOf: 'd1' })
    const retry = worker({ key: 'worker:d3', dispatchId: 'd3', retryOf: 'd2' })
    const index = indexChatTreeWorkers([chat([retry], [root, followUp])])

    expect(collectChatTreeWorkerChain(index, 'd3').map((row) => row.dispatchId)).toEqual([
      'd1',
      'd2',
      'd3'
    ])
  })

  it('stops at a predecessor the tree no longer lists and at a cycle', () => {
    const lone = worker({ key: 'worker:d9', dispatchId: 'd9', followUpOf: 'gone' })
    const index = indexChatTreeWorkers([chat([lone])])
    expect(collectChatTreeWorkerChain(index, 'd9').map((row) => row.dispatchId)).toEqual(['d9'])
    expect(collectChatTreeWorkerChain(index, 'missing')).toEqual([])

    const a = worker({ key: 'worker:a', dispatchId: 'a', followUpOf: 'b' })
    const b = worker({ key: 'worker:b', dispatchId: 'b', followUpOf: 'a' })
    const cyclic = indexChatTreeWorkers([chat([a, b])])
    expect(collectChatTreeWorkerChain(cyclic, 'b').map((row) => row.dispatchId)).toEqual(['a', 'b'])
  })
})

describe('chatTreeWorkerForNode', () => {
  it('acts on the chain tip when the tree lists it, else on its root, and on nothing it lacks', () => {
    const root = worker({ dispatchId: 'd1', state: 'done', settledAt: NOW })
    const tip = worker({ key: 'worker:d2', dispatchId: 'd2', followUpOf: 'd1' })
    const index = indexChatTreeWorkers([chat([tip], [root])])
    const graph = buildBotChatTreeOrchestrationGraph(BOT, [chat([tip], [root])])
    const node = graph.nodes.find((candidate) => candidate.dispatchId === 'd1')

    expect(node).toMatchObject({ dispatchId: 'd1', latestDispatchId: 'd2' })
    expect(chatTreeWorkerForNode(index, node ?? graph.nodes[0])).toBe(tip)
    expect(chatTreeWorkerForNode(index, { dispatchId: 'd1', latestDispatchId: null })).toBe(root)
    expect(
      chatTreeWorkerForNode(index, { dispatchId: 'd7', latestDispatchId: 'd7' })
    ).toBeUndefined()
  })
})

describe('chatTreeWorkerAttempts', () => {
  it('names a retry or a follow-up as one when the attempt before it paged out of the tree', () => {
    const lone = chat([
      worker({ key: 'worker:d2', dispatchId: 'd2', followUpOf: 'paged-out' }),
      worker({ key: 'worker:d3', dispatchId: 'd3', retryOf: 'paged-out' })
    ])

    expect(chatTreeWorkerAttempts(lone.running).map((attempt) => attempt.relation)).toEqual([
      'follow-up',
      'retry'
    ])
    expect(chatTreeWorkerAttempts([worker()]).map((attempt) => attempt.relation)).toEqual(['start'])
  })

  it("carries each attempt's own times and never dates a settle the host left undated", () => {
    expect(
      chatTreeWorkerAttempts([
        worker({
          state: 'failed',
          startedAt: NOW - 500_000,
          settledUndated: true,
          settledAt: NOW - 400_000,
          summary: 'exit 1'
        }),
        worker({
          key: 'worker:d2',
          dispatchId: 'd2',
          retryOf: 'd1',
          startedAt: NOW - 300_000,
          lastActivityAt: NOW - 1000,
          progressNote: 'Running tests'
        }),
        worker({
          key: 'worker:d3',
          dispatchId: 'd3',
          followUpOf: 'd2',
          state: 'done',
          startedAt: NOW - 200_000,
          settledAt: NOW - 20_000,
          summary: 'All tests green'
        })
      ])
    ).toEqual([
      {
        relation: 'start',
        state: 'failed',
        startedAt: NOW - 500_000,
        settledAt: null,
        lastActivityAt: NOW - 30_000,
        summary: 'exit 1'
      },
      {
        relation: 'retry',
        state: 'working',
        startedAt: NOW - 300_000,
        settledAt: null,
        lastActivityAt: NOW - 1000,
        summary: null
      },
      {
        relation: 'follow-up',
        state: 'completed',
        startedAt: NOW - 200_000,
        settledAt: NOW - 20_000,
        lastActivityAt: NOW - 30_000,
        summary: 'All tests green'
      }
    ])
  })
})
