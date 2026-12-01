import { describe, expect, it } from 'vitest'
import type { OrchestrationSessionWorker } from '../orchestration-session-workers'
import { BotChatTreeReadSchema } from './bot-chat-tree-schema'
import { buildBotChatTree } from './bot-chat-tree-model'

const HOME = {
  chatId: 'home',
  title: 'Home',
  origin: 'home' as const,
  live: 'idle' as const,
  lastActiveAt: 0,
  unread: false,
  closed: false
}

const CHILD = {
  id: 'ctx_child',
  chatId: 'home',
  settled: false,
  failed: false,
  at: 1_000,
  worktreeId: 'repo::/wt'
}

function sessionWorker(
  overrides: Partial<OrchestrationSessionWorker> = {}
): OrchestrationSessionWorker {
  return {
    dispatchId: 'ctx_child',
    taskId: 'task_child',
    runId: 'run_1',
    title: 'Review the migration',
    agent: 'codex',
    state: 'working',
    pendingQuestion: true,
    liveness: 'live',
    host: 'local',
    worktreeId: 'repo::/wt',
    paneKey: 'tab_child:11111111-1111-4111-8111-111111111111',
    chatSessionId: null,
    progressNote: 'reading the diff',
    startedAt: 1_000,
    settledAt: null,
    createdAt: 900,
    assigneeSessionId: '66666666-7777-4888-8999-aaaaaaaaaaaa',
    creatorDispatchId: 'ctx_parent',
    creatorSessionId: '11111111-2222-4333-8444-555555555555',
    depth: 2,
    phase: 'review',
    reviewOfDispatchId: 'ctx_code',
    reviewVerdict: 'fail',
    followUpOf: null,
    retryOf: 'ctx_child_first',
    lastActivityAt: 1_500,
    itemRef: 'bot-item:7',
    ...overrides
  }
}

describe('a chat tree worker row carries what the orchestration canvas reads', () => {
  it('exposes parent, depth, phase, review target and the rest of its record from its worker read', () => {
    const tree = buildBotChatTree({
      chats: [HOME],
      placed: [{ dispatch: CHILD, chatId: 'home' }],
      workers: new Map([['ctx_child', sessionWorker()]])
    })

    expect(tree.chats[0].running).toEqual([
      expect.objectContaining({
        key: 'worker:ctx_child',
        dispatchId: 'ctx_child',
        createdAt: 900,
        assigneeSessionId: '66666666-7777-4888-8999-aaaaaaaaaaaa',
        creatorDispatchId: 'ctx_parent',
        creatorSessionId: '11111111-2222-4333-8444-555555555555',
        depth: 2,
        phase: 'review',
        reviewOfDispatchId: 'ctx_code',
        reviewVerdict: 'fail',
        followUpOf: null,
        retryOf: 'ctx_child_first',
        progressNote: 'reading the diff',
        lastActivityAt: 1_500,
        pendingQuestion: true,
        itemRef: 'bot-item:7'
      })
    ])
  })

  it('says null, not nothing, where a root worker has no parent, phase, review target or verdict', () => {
    const tree = buildBotChatTree({
      chats: [HOME],
      placed: [{ dispatch: CHILD, chatId: 'home' }],
      workers: new Map([
        [
          'ctx_child',
          sessionWorker({
            assigneeSessionId: null,
            creatorDispatchId: null,
            creatorSessionId: null,
            depth: 1,
            phase: null,
            reviewOfDispatchId: null,
            reviewVerdict: null,
            retryOf: null,
            progressNote: null,
            lastActivityAt: 1_000,
            pendingQuestion: false,
            itemRef: null
          })
        ]
      ])
    })

    expect(tree.chats[0].running[0]).toMatchObject({
      assigneeSessionId: null,
      creatorDispatchId: null,
      creatorSessionId: null,
      depth: 1,
      phase: null,
      reviewOfDispatchId: null,
      reviewVerdict: null,
      retryOf: null,
      progressNote: null,
      lastActivityAt: 1_000,
      pendingQuestion: false,
      itemRef: null
    })
  })

  it('a row without a worker record keeps its shape and says nothing about lineage', () => {
    const tree = buildBotChatTree({
      chats: [HOME],
      placed: [{ dispatch: CHILD, chatId: 'home' }],
      workers: new Map()
    })

    expect(tree.chats[0].running[0]).toMatchObject({
      key: 'worker:ctx_child',
      dispatchId: 'ctx_child'
    })
    expect(tree.chats[0].running[0]).not.toHaveProperty('phase')
  })

  it('the client parse keeps every field, and drops only a malformed one', () => {
    const row = {
      key: 'worker:ctx_child',
      title: 'Review',
      state: 'running',
      startedAt: 1_000,
      dispatchId: 'ctx_child',
      createdAt: 900,
      assigneeSessionId: null,
      creatorDispatchId: 'ctx_parent',
      depth: 2,
      phase: 'review',
      reviewOfDispatchId: 'ctx_code',
      reviewVerdict: 'pass',
      lastActivityAt: 1_500,
      pendingQuestion: true
    }
    const parsed = BotChatTreeReadSchema.parse({
      chats: [
        {
          ...HOME,
          running: [
            row,
            { ...row, key: 'worker:ctx_odd', phase: 'testing', reviewVerdict: 'maybe' }
          ],
          runningTotal: 2,
          finished: [],
          finishedTotal: 0,
          failedTotal: 0
        }
      ],
      workspaceChats: {}
    })

    expect(parsed.chats[0].running[0]).toMatchObject({
      createdAt: 900,
      assigneeSessionId: null,
      creatorDispatchId: 'ctx_parent',
      depth: 2,
      phase: 'review',
      reviewOfDispatchId: 'ctx_code',
      reviewVerdict: 'pass',
      lastActivityAt: 1_500,
      pendingQuestion: true
    })
    expect(parsed.chats[0].running[1]).toMatchObject({ key: 'worker:ctx_odd' })
    expect(parsed.chats[0].running[1].phase).toBeUndefined()
    expect(parsed.chats[0].running[1].reviewVerdict).toBeUndefined()
  })
})
