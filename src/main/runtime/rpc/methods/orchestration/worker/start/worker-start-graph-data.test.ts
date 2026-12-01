import { afterEach, describe, expect, it, vi } from 'vitest'
import '../../../../../orchestration/db/contract-constants'
import '../../../../../orchestration/db/messages/mailbox-routing-page'
import '../../../../../orchestration/db/dispatch-row-writer'
import '../../../../../orchestration/db/attempt-outcome-projection'
import { eraseRpcMethods, isStreamingMethod, type RpcContext } from '../../../../core'
import { ORCHESTRATION_METHODS } from '../../orchestration'
import { readDispatchWorkers } from '../session-workers-method'
import {
  coordinatorPaneKey,
  createWorkerReleaseFixture,
  isStartReceipt,
  type WorkerReleaseFixture
} from '../release/worker-release.test-fixture'

function workerNumberOf(handle: string): string | null {
  return /^term_worker_(\d+)$/.exec(handle)?.[1] ?? null
}

function workerPaneKey(handle: string): string | null {
  const worker = workerNumberOf(handle)
  return worker
    ? `tab_worker_${worker}:${worker.padStart(8, '0')}-bbbb-4bbb-8bbb-bbbbbbbbbbbb`
    : null
}

function createWorkerStartFixture(): WorkerReleaseFixture & {
  start: (params: Record<string, unknown>) => Promise<{
    task: { id: string }
    dispatch: NonNullable<ReturnType<WorkerReleaseFixture['db']['getDispatchContextById']>>
  }>
} {
  const base = createWorkerReleaseFixture()
  const { db, runtime } = base
  let started = 0
  vi.spyOn(runtime, 'createTerminal').mockImplementation(async () => {
    started += 1
    return { handle: `term_worker_${started}`, worktreeId: 'repo::worktree', title: 'worker' }
  })
  vi.spyOn(runtime, 'getTerminalPaneKey').mockImplementation(
    (handle) =>
      workerPaneKey(handle) ??
      (handle === 'term_coord'
        ? coordinatorPaneKey
        : handle === 'term_coord2'
          ? 'tab_coord2:cccccccc-cccc-4ccc-8ccc-cccccccccccc'
          : null)
  )
  vi.spyOn(runtime, 'getTerminalProcessIncarnation').mockImplementation((handle) =>
    workerPaneKey(handle) ? `pty-${handle}:11111111-1111-4111-8111-111111111111` : null
  )
  vi.spyOn(runtime, 'getOrchestrationDispatchAuthority').mockImplementation((handle) => {
    const paneKey = workerPaneKey(handle)
    const processIncarnation = runtime.getTerminalProcessIncarnation(handle)
    return paneKey && processIncarnation
      ? {
          runtimeId: 'runtime_graph_data',
          terminalHandle: handle,
          ptyId: `pty_${handle}`,
          worktreeId: 'repo::worktree',
          processIncarnation,
          paneKey,
          launchTokenHash: null,
          hostScope: { kind: 'local', hostId: 'local' }
        }
      : null
  })
  const ctx: RpcContext = { runtime }
  return {
    ...base,
    async start(params) {
      const method = eraseRpcMethods(ORCHESTRATION_METHODS).find(
        (entry) => entry.name === 'orchestration.workerStart'
      )
      if (!method || isStreamingMethod(method)) {
        throw new Error('orchestration.workerStart not found')
      }
      const receipt = await method.handler(
        method.params!.parse({ spec: 'graph data fixture task', agent: 'codex', ...params }),
        ctx
      )
      if (!isStartReceipt(receipt)) {
        throw new Error('worker start returned no receipt')
      }
      expect(receipt.state).toBe('ready')
      const dispatch = db.getDispatchContextById(receipt.dispatchId)
      if (!dispatch) {
        throw new Error('worker start wrote no Dispatch')
      }
      return { task: { id: dispatch.task_id }, dispatch }
    }
  }
}

describe('what worker-start records for the orchestration graph', () => {
  let fixture: ReturnType<typeof createWorkerStartFixture> | null = null

  afterEach(() => {
    fixture?.db.close()
    fixture = null
    vi.restoreAllMocks()
  })

  it('stores --phase and --reviews on the started Dispatch and shows them again', async () => {
    fixture = createWorkerStartFixture()
    const { db, call, start } = fixture
    const reviewed = await start({ from: 'term_coord' })

    const reviewer = await start({
      from: 'term_coord',
      phase: 'review',
      reviews: reviewed.dispatch.id
    })

    expect(db.getDispatchContextById(reviewer.dispatch.id)).toMatchObject({
      phase: 'review',
      review_of_dispatch_id: reviewed.dispatch.id
    })
    await expect(
      call('orchestration.workerShow', { dispatch: reviewer.dispatch.id })
    ).resolves.toMatchObject({
      dispatch: { phase: 'review', reviewOfDispatchId: reviewed.dispatch.id }
    })
    expect(db.getDispatchContextById(reviewed.dispatch.id)).toMatchObject({
      phase: null,
      review_of_dispatch_id: null
    })
    const reads = await readDispatchWorkers(fixture.runtime, [
      reviewer.dispatch.id,
      reviewed.dispatch.id
    ])
    expect(reads).toMatchObject([
      {
        dispatchId: reviewer.dispatch.id,
        phase: 'review',
        reviewOfDispatchId: reviewed.dispatch.id,
        reviewVerdict: null,
        model: null,
        createdAt: expect.any(Number),
        assigneeSessionId: null,
        creatorDispatchId: null,
        creatorSessionId: null,
        depth: 1,
        followUpOf: null,
        retryOf: null,
        itemRef: null,
        pendingQuestion: false,
        lastActivityAt: expect.any(Number)
      },
      { dispatchId: reviewed.dispatch.id, phase: null, reviewOfDispatchId: null }
    ])
  })

  it('refuses --reviews naming no Dispatch before anything is written', async () => {
    fixture = createWorkerStartFixture()
    const { db, start } = fixture

    await expect(start({ from: 'term_coord', reviews: 'ctx_missing' })).rejects.toMatchObject({
      code: 'dispatch_not_found',
      message: expect.stringContaining('--reviews names Dispatch ctx_missing'),
      data: { effectsApplied: false }
    })
    expect(db.db.prepare('SELECT COUNT(*) AS count FROM dispatch_contexts').get()).toEqual({
      count: 0
    })
    expect(db.db.prepare('SELECT COUNT(*) AS count FROM tasks').get()).toEqual({ count: 0 })
  })

  it('accepts a review target in another Run: a review may look back at earlier work', async () => {
    fixture = createWorkerStartFixture()
    const { db, start } = fixture
    const earlier = await start({ from: 'term_coord2' })

    const reviewer = await start({
      from: 'term_coord',
      phase: 'review',
      reviews: earlier.dispatch.id
    })

    expect(reviewer.dispatch.run_id).not.toBe(earlier.dispatch.run_id)
    expect(db.getDispatchContextById(reviewer.dispatch.id)).toMatchObject({
      phase: 'review',
      review_of_dispatch_id: earlier.dispatch.id
    })
  })

  it('refuses a phase outside the allowed list', () => {
    fixture = createWorkerStartFixture()
    const method = eraseRpcMethods(ORCHESTRATION_METHODS).find(
      (entry) => entry.name === 'orchestration.workerStart'
    )!

    expect(() =>
      method.params!.parse({
        spec: 'any phase',
        from: 'term_coord',
        agent: 'codex',
        phase: 'testing'
      })
    ).toThrow(/Invalid --phase; expected one of: idea, spec, approve, code, review, rebase, pr/)
  })

  it('links a helper to the worker that started it, one level deeper', async () => {
    fixture = createWorkerStartFixture()
    const { db, start } = fixture
    const parent = await start({ from: 'term_coord' })
    expect(parent.dispatch).toMatchObject({ depth: 1, creator_dispatch_id: null })

    const child = await start({ from: 'term_worker_1' })

    expect(db.getDispatchContextById(child.dispatch.id)).toMatchObject({
      creator_dispatch_id: parent.dispatch.id,
      depth: 2,
      creator_handle: 'term_worker_1',
      run_id: parent.dispatch.run_id
    })
    expect(db.getTask(child.task.id)).toMatchObject({
      parent_id: parent.task.id,
      run_id: parent.dispatch.run_id
    })
  })
})
