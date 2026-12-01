import { afterEach, describe, expect, it, vi } from 'vitest'
import { dispatch as dispatchCliCommand } from '../../dispatch/dispatch'
import { RuntimeClient } from '../../runtime/client'
import { ORCHESTRATION_WORKER_PHASE_RUNTIME_CAPABILITY } from '../../../shared/orchestration/orchestration-runtime-capabilities'
import { ORCHESTRATION_WORKER_PHASES } from '../../../shared/orchestration/workers/worker-phase'

describe('orchestration task-update --phase', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  function clientAnswering(capabilities: string[], updates: Record<string, unknown>[]) {
    const client = new RuntimeClient('/tmp/orca-unused', 1_000, null, null)
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(client, 'call').mockImplementation(async (method: string, params: unknown) => {
      if (method === 'status.get') {
        return { id: 'req_status', ok: true, result: { capabilities }, _meta: { runtimeId: 'rt' } }
      }
      if (method === 'orchestration.taskUpdate') {
        updates.push(params as Record<string, unknown>)
        return {
          id: 'req_update',
          ok: true,
          result: {
            task: { id: 'task_1', status: 'dispatched' },
            dispatchId: 'ctx_1',
            phase: 'review'
          },
          _meta: { runtimeId: 'rt' }
        }
      }
      throw new Error(`unexpected ${method}`)
    })
    return client
  }

  function updateTask(client: RuntimeClient, flags: [string, string][]) {
    return dispatchCliCommand(['orchestration', 'task-update'], {
      flags: new Map<string, string | boolean>([['from', 'term_worker'], ...flags]),
      client,
      cwd: '/tmp',
      json: true
    })
  }

  it.each(ORCHESTRATION_WORKER_PHASES)(
    'accepts --phase %s as a passive worker update',
    async (phase) => {
      const updates: Record<string, unknown>[] = []
      const client = clientAnswering([ORCHESTRATION_WORKER_PHASE_RUNTIME_CAPABILITY], updates)

      await updateTask(client, [['phase', phase]])

      expect(updates).toHaveLength(1)
      expect(updates[0]).toMatchObject({ phase })
      expect(updates[0].status).toBeUndefined()
    }
  )

  it('rejects a phase outside the allowed list, naming every allowed one', async () => {
    const updates: Record<string, unknown>[] = []
    const client = clientAnswering([ORCHESTRATION_WORKER_PHASE_RUNTIME_CAPABILITY], updates)

    await expect(updateTask(client, [['phase', 'testing']])).rejects.toMatchObject({
      code: 'invalid_argument',
      message: `invalid phase 'testing', expected one of: ${ORCHESTRATION_WORKER_PHASES.join(', ')}`
    })
    expect(updates).toEqual([])
  })

  it('refuses --phase together with --status', async () => {
    const updates: Record<string, unknown>[] = []
    const client = clientAnswering([ORCHESTRATION_WORKER_PHASE_RUNTIME_CAPABILITY], updates)

    await expect(
      updateTask(client, [
        ['id', 'task_1'],
        ['status', 'dispatched'],
        ['phase', 'review']
      ])
    ).rejects.toMatchObject({
      code: 'invalid_argument',
      message: '--phase is for passive worker updates and cannot be combined with --status.'
    })
    expect(updates).toEqual([])
  })
})
