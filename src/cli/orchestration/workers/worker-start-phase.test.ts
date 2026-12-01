import { afterEach, describe, expect, it, vi } from 'vitest'
import { dispatch as dispatchCliCommand } from '../../dispatch/dispatch'
import { RuntimeClient } from '../../runtime/client'
import { ORCHESTRATION_WORKER_PHASE_RUNTIME_CAPABILITY } from '../../../shared/orchestration/orchestration-runtime-capabilities'
import { ORCHESTRATION_WORKER_PHASES } from '../../../shared/orchestration/workers/worker-phase'

const READY_RECEIPT = { dispatchId: 'ctx_reviewer', taskId: 'task_review', state: 'ready' }

describe('orchestration worker-start --phase and --reviews', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  function clientAnswering(capabilities: string[], started: unknown[]) {
    const client = new RuntimeClient('/tmp/orca-unused', 1_000, null, null)
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(client, 'call').mockImplementation(async (method: string, params: unknown) => {
      if (method === 'status.get') {
        return { id: 'req_status', ok: true, result: { capabilities }, _meta: { runtimeId: 'rt' } }
      }
      if (method === 'orchestration.workerStart') {
        started.push(params)
        return { id: 'req_start', ok: true, result: READY_RECEIPT, _meta: { runtimeId: 'rt' } }
      }
      throw new Error(`unexpected ${method}`)
    })
    return client
  }

  function startWorker(client: RuntimeClient, phase: string, extra: [string, string][] = []) {
    return dispatchCliCommand(['orchestration', 'worker-start'], {
      flags: new Map<string, string | boolean>([
        ['spec', 'Review the migration'],
        ['from', 'term_coord'],
        ['agent', 'codex'],
        ['phase', phase],
        ...extra
      ]),
      client,
      cwd: '/tmp',
      json: true
    })
  }

  it.each(ORCHESTRATION_WORKER_PHASES)(
    'accepts --phase %s and passes it with --reviews',
    async (phase) => {
      const started: unknown[] = []
      const client = clientAnswering([ORCHESTRATION_WORKER_PHASE_RUNTIME_CAPABILITY], started)

      await startWorker(client, phase, [['reviews', 'ctx_reviewed']])

      expect(started).toHaveLength(1)
      expect(started[0]).toMatchObject({ phase, reviews: 'ctx_reviewed' })
    }
  )

  it('rejects a phase outside the allowed list, naming every allowed one, before any start', async () => {
    const started: unknown[] = []
    const client = clientAnswering([ORCHESTRATION_WORKER_PHASE_RUNTIME_CAPABILITY], started)

    await expect(startWorker(client, 'testing')).rejects.toMatchObject({
      code: 'invalid_argument',
      message: `invalid phase 'testing', expected one of: ${ORCHESTRATION_WORKER_PHASES.join(', ')}`
    })
    expect(started).toEqual([])
  })

  it('refuses an empty --phase by name, as task-update does, instead of starting an unmarked worker', async () => {
    const started: unknown[] = []
    const client = clientAnswering([ORCHESTRATION_WORKER_PHASE_RUNTIME_CAPABILITY], started)

    await expect(startWorker(client, '')).rejects.toMatchObject({
      code: 'invalid_argument',
      message: `invalid phase '', expected one of: ${ORCHESTRATION_WORKER_PHASES.join(', ')}`
    })
    expect(started).toEqual([])
  })

  it('refuses an empty --reviews instead of starting a reviewer with no target', async () => {
    const started: unknown[] = []
    const client = clientAnswering([ORCHESTRATION_WORKER_PHASE_RUNTIME_CAPABILITY], started)

    await expect(startWorker(client, 'review', [['reviews', '']])).rejects.toMatchObject({
      code: 'invalid_argument',
      message: '--reviews requires a value; it was passed empty.'
    })
    expect(started).toEqual([])
  })

  it('refuses --phase on a runtime that predates it instead of starting an unmarked worker', async () => {
    const started: unknown[] = []
    const client = clientAnswering([], started)

    await expect(startWorker(client, 'review')).rejects.toMatchObject({
      code: 'incompatible_runtime'
    })
    expect(started).toEqual([])
  })
})
