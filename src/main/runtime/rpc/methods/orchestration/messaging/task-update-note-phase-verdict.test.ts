import { afterEach, describe, expect, it, vi } from 'vitest'
import { createOrchestrationRpcHarness } from '../rpc-test-harness'
import { isOrcaSessionId } from '../../../../../../shared/agent-session/identity/orca-session-address'

const CREATOR_SESSION = '11111111-1111-4111-8111-111111111111'
const WORKER_HANDLE = 'term_worker'
const WORKER_PANE = 'tab_worker:bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const OTHER_WORKER_HANDLE = 'term_other'
const OTHER_WORKER_PANE = 'tab_other:cccccccc-cccc-4ccc-8ccc-cccccccccccc'

describe('orchestration.taskUpdate passive --phase and --verdict', () => {
  const harness = createOrchestrationRpcHarness()
  afterEach(() => {
    vi.restoreAllMocks()
    harness.cleanup()
  })

  function startSupervisedWorker(
    state: ReturnType<typeof harness.setup>,
    handle = WORKER_HANDLE,
    paneKey = WORKER_PANE,
    spec = 'Implement passive task notes',
    reviewOf?: string
  ) {
    if (!isOrcaSessionId(CREATOR_SESSION)) {
      throw new Error('Expected valid creator session UUID')
    }
    const task = state.db.createTask({ spec })
    const { dispatch } = state.db.createStartingWorkerDispatch({
      creator: { kind: 'session', orcaSessionId: CREATOR_SESSION },
      maxDepth: 10,
      taskId: task.id,
      startOptions: { agent: 'codex' },
      ...(reviewOf ? { reviewOf } : {})
    })
    state.db.prepareStartingWorkerAuthority({
      dispatchId: dispatch.id,
      handle,
      paneKey,
      processIncarnation: `runtime_test:${handle}:1`,
      worktreeId: 'repo_1::/tmp/wt',
      effects: [],
      setupState: 'not_applicable'
    })
    state.db.markWorkerDispatchReady(dispatch.id)
    return { task, dispatch }
  }

  it('refuses --verdict from a worker that reviews nothing, before anything is written', async () => {
    const state = harness.setup()
    const { db, runtime, ctx } = state
    vi.spyOn(runtime, 'getTerminalPaneKey').mockImplementation((handle) =>
      handle === 'term_coord'
        ? harness.coordinatorPaneKey
        : handle === WORKER_HANDLE
          ? WORKER_PANE
          : null
    )
    vi.spyOn(runtime, 'notifyMessageArrived').mockImplementation(() => {})
    const { dispatch } = startSupervisedWorker(state)

    await expect(
      harness.call(
        'orchestration.taskUpdate',
        { callerTerminalHandle: WORKER_HANDLE, verdict: 'pass', phase: 'review' },
        ctx
      )
    ).rejects.toMatchObject({
      code: 'invalid_argument',
      message: expect.stringContaining('--verdict'),
      data: { effectsApplied: false }
    })
    expect(db.getDispatchContextById(dispatch.id)).toMatchObject({
      review_of_dispatch_id: null,
      review_verdict: null,
      phase: null
    })
  })

  it('moves an active worker between phases and records its review verdict, passively, keeping both once it settles', async () => {
    const state = harness.setup()
    const { db, runtime, ctx } = state
    vi.spyOn(runtime, 'getTerminalPaneKey').mockImplementation((handle) =>
      handle === 'term_coord'
        ? harness.coordinatorPaneKey
        : handle === WORKER_HANDLE
          ? WORKER_PANE
          : null
    )
    vi.spyOn(runtime, 'notifyMessageArrived').mockImplementation(() => {})
    const changes: { dispatchId: string | null; change: string }[] = []
    db.workerStatusListener = (dispatchId, change) => {
      changes.push({ dispatchId, change })
    }
    const reviewed = startSupervisedWorker(
      state,
      OTHER_WORKER_HANDLE,
      OTHER_WORKER_PANE,
      'The reviewed work'
    )
    const { task, dispatch } = startSupervisedWorker(
      state,
      WORKER_HANDLE,
      WORKER_PANE,
      'The review',
      reviewed.dispatch.id
    )
    await harness.call(
      'orchestration.taskUpdate',
      { callerTerminalHandle: WORKER_HANDLE, note: 'reading the diff' },
      ctx
    )
    changes.length = 0

    await expect(
      harness.call(
        'orchestration.taskUpdate',
        { callerTerminalHandle: WORKER_HANDLE, phase: 'review' },
        ctx
      )
    ).resolves.toMatchObject({
      task: { id: task.id, status: 'dispatched' },
      dispatchId: dispatch.id,
      phase: 'review'
    })

    expect(db.getDispatchContextById(dispatch.id)).toMatchObject({
      phase: 'review',
      progress_note: 'reading the diff'
    })
    expect(changes).toEqual([{ dispatchId: dispatch.id, change: 'written' }])
    expect(db.db.prepare('SELECT COUNT(*) AS count FROM messages').get()).toEqual({ count: 0 })

    await harness.call(
      'orchestration.taskUpdate',
      { callerTerminalHandle: WORKER_HANDLE, phase: 'pr', note: 'opened the PR' },
      ctx
    )
    expect(db.getDispatchContextById(dispatch.id)).toMatchObject({
      phase: 'pr',
      progress_note: 'opened the PR'
    })

    await expect(
      harness.call(
        'orchestration.taskUpdate',
        { callerTerminalHandle: WORKER_HANDLE, verdict: 'fail' },
        ctx
      )
    ).resolves.toMatchObject({
      task: { id: task.id, status: 'dispatched' },
      dispatchId: dispatch.id,
      reviewVerdict: 'fail'
    })
    expect(db.getDispatchContextById(dispatch.id)).toMatchObject({
      review_verdict: 'fail',
      phase: 'pr',
      progress_note: 'opened the PR'
    })

    await expect(
      harness.call(
        'orchestration.taskUpdate',
        { id: task.id, phase: 'review', callerTerminalHandle: 'term_coord' },
        ctx
      )
    ).rejects.toMatchObject({ code: 'forbidden' })
    await expect(
      harness.call(
        'orchestration.taskUpdate',
        { id: task.id, verdict: 'pass', callerTerminalHandle: 'term_coord' },
        ctx
      )
    ).rejects.toMatchObject({ code: 'forbidden' })
    const params = harness.findMethod('orchestration.taskUpdate').params!
    expect(() => params.parse({ phase: 'testing' })).toThrow(/Invalid --phase; expected one of:/)
    expect(() => params.parse({ verdict: 'maybe' })).toThrow(/Invalid --verdict; expected one of:/)
    expect(() => params.parse({ id: task.id, status: 'dispatched', phase: 'review' })).toThrow(
      /--phase is for passive worker updates and cannot be combined with --status/
    )
    expect(() => params.parse({ id: task.id, status: 'dispatched', verdict: 'pass' })).toThrow(
      /--verdict is for passive worker updates and cannot be combined with --status/
    )

    db.failDispatch(dispatch.id, 'done', { workerProcessExited: true })
    expect(db.getDispatchContextById(dispatch.id)).toMatchObject({
      phase: 'pr',
      review_verdict: 'fail',
      progress_note: null
    })
  })
})
