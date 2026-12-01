import { describe, expect, it } from 'vitest'
import type { OrchestrationSessionWorker } from '../../../shared/orchestration-session-workers'
import { sameWorker, workersEqual } from './orchestration-session-worker-equality'

function worker(overrides: Partial<OrchestrationSessionWorker> = {}): OrchestrationSessionWorker {
  return {
    dispatchId: 'ctx_1',
    taskId: 'task_1',
    runId: 'run_1',
    title: 'Review the migration',
    agent: 'codex',
    state: 'working',
    liveness: 'live',
    host: 'local',
    worktreeId: 'repo::/wt',
    paneKey: 'tab_worker:11111111-1111-4111-8111-111111111111',
    chatSessionId: null,
    startedAt: 1_000,
    settledAt: null,
    ...overrides
  }
}

const CANVAS_FIELDS: Partial<OrchestrationSessionWorker>[] = [
  { phase: 'review' },
  { reviewOfDispatchId: 'ctx_2' },
  { reviewVerdict: 'pass' },
  { progressNote: 'reading the diff' },
  { depth: 2 },
  { createdAt: 900 },
  { lastActivityAt: 1_500 },
  { assigneeSessionId: '66666666-7777-4888-8999-aaaaaaaaaaaa' },
  { creatorDispatchId: 'ctx_parent' },
  { creatorSessionId: '11111111-2222-4333-8444-555555555555' },
  { followUpOf: 'ctx_earlier' },
  { retryOf: 'ctx_failed' },
  { itemRef: 'bot-item:7' },
  { model: 'gpt-5.2-codex' }
]

describe('two reads of one worker', () => {
  it('are the same worker while nothing changed', () => {
    expect(sameWorker(worker(), worker())).toBe(true)
    expect(workersEqual([worker()], [worker()])).toBe(true)
  })

  it('are different workers once any field the canvas draws changed', () => {
    for (const change of CANVAS_FIELDS) {
      expect(sameWorker(worker(), worker(change))).toBe(false)
    }
    expect(workersEqual([worker()], [worker({ phase: 'review' })])).toBe(false)
  })
})
