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
  createdAt: 900,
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
    model: 'gpt-5.2-codex',
    startedAt: 1_000,
    settledAt: null,
    createdAt: 950,
    assigneeSessionId: '66666666-7777-4888-8999-aaaaaaaaaaaa',
    creatorDispatchId: 'ctx_parent',
    creatorSessionId: '11111111-2222-4333-8444-555555555555',
    depth: 3,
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

function rowsOf(worker: OrchestrationSessionWorker | undefined, dispatch = CHILD) {
  const tree = buildBotChatTree({
    chats: [HOME],
    placed: [{ dispatch, chatId: 'home' }],
    workers: worker ? new Map([['ctx_child', worker]]) : new Map()
  })
  return [...tree.chats[0].running, ...tree.chats[0].finished]
}

function rowOf(worker: OrchestrationSessionWorker | undefined, dispatch = CHILD) {
  return rowsOf(worker, dispatch)[0]
}

describe('a chat tree worker row carries what the orchestration canvas reads', () => {
  it('exposes parent, depth, phase, review target and the rest of its record, which wins over its placement', () => {
    expect(rowOf(sessionWorker())).toEqual(
      expect.objectContaining({
        key: 'worker:ctx_child',
        dispatchId: 'ctx_child',
        createdAt: 950,
        assigneeSessionId: '66666666-7777-4888-8999-aaaaaaaaaaaa',
        creatorDispatchId: 'ctx_parent',
        creatorSessionId: '11111111-2222-4333-8444-555555555555',
        depth: 3,
        phase: 'review',
        reviewOfDispatchId: 'ctx_code',
        reviewVerdict: 'fail',
        followUpOf: null,
        retryOf: 'ctx_child_first',
        progressNote: 'reading the diff',
        model: 'gpt-5.2-codex',
        lastActivityAt: 1_500,
        pendingQuestion: true,
        itemRef: 'bot-item:7'
      })
    )
  })

  it('says null, not nothing, where a worker has no parent, phase, review target, verdict, note or model', () => {
    expect(
      rowOf(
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
          model: null,
          lastActivityAt: 1_000,
          pendingQuestion: false,
          itemRef: null
        })
      )
    ).toMatchObject({
      assigneeSessionId: null,
      creatorDispatchId: null,
      creatorSessionId: null,
      depth: 1,
      phase: null,
      reviewOfDispatchId: null,
      reviewVerdict: null,
      retryOf: null,
      progressNote: null,
      model: null,
      lastActivityAt: 1_000,
      pendingQuestion: false,
      itemRef: null
    })
  })

  it('a record that reads none of them still yields a number and nulls, from the placement', () => {
    expect(
      rowOf(
        sessionWorker({
          createdAt: undefined,
          depth: undefined,
          lastActivityAt: undefined,
          progressNote: undefined,
          progressUpdatedAt: undefined,
          model: undefined
        })
      )
    ).toMatchObject({
      createdAt: 900,
      depth: 1,
      lastActivityAt: 1_000,
      progressNote: null,
      model: null
    })
  })

  it('a row without a worker record still carries its Dispatch times, and says nothing about phase', () => {
    expect(rowOf(undefined)).toMatchObject({
      key: 'worker:ctx_child',
      dispatchId: 'ctx_child',
      createdAt: 900,
      depth: 1,
      lastActivityAt: 1_000,
      progressNote: null,
      model: null
    })
    expect(rowOf(undefined)).not.toHaveProperty('phase')
    expect(rowOf(undefined, { ...CHILD, settled: true, at: 1_500 })?.lastActivityAt).toBe(1_500)
  })

  it('the client parse keeps every field from this host, and fills the required ones from an older host', () => {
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
      pendingQuestion: true,
      model: 'gpt-5.2-codex'
    }
    const older = { key: 'worker:ctx_old', title: 'Older host', state: 'done', startedAt: 2_000 }
    const parsed = BotChatTreeReadSchema.parse({
      chats: [
        {
          ...HOME,
          running: [
            row,
            older,
            { ...row, key: 'worker:ctx_odd', phase: 'testing', reviewVerdict: 'maybe' }
          ],
          runningTotal: 3,
          finished: [{ ...older, key: 'worker:ctx_done', settledAt: 2_400 }],
          finishedTotal: 1,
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
      pendingQuestion: true,
      model: 'gpt-5.2-codex'
    })
    expect(parsed.chats[0].running[1]).toEqual({
      key: 'worker:ctx_old',
      title: 'Older host',
      state: 'done',
      startedAt: 2_000,
      depth: 1,
      createdAt: 2_000,
      lastActivityAt: 2_000,
      progressNote: null,
      model: null
    })
    expect(parsed.chats[0].finished[0]).toMatchObject({ lastActivityAt: 2_400 })
    expect(parsed.chats[0].running[2]).toMatchObject({ key: 'worker:ctx_odd' })
    expect(parsed.chats[0].running[2].phase).toBeUndefined()
    expect(parsed.chats[0].running[2].reviewVerdict).toBeUndefined()
  })
})
