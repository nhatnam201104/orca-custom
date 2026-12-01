import { afterEach, describe, expect, it, vi } from 'vitest'
import { dispatch as dispatchCliCommand } from '../../dispatch/dispatch'
import { RuntimeClient } from '../../runtime/client'
import { ORCHESTRATION_WORKER_PHASE_RUNTIME_CAPABILITY } from '../../../shared/orchestration/orchestration-runtime-capabilities'
import { ORCHESTRATION_WORKER_PHASES } from '../../../shared/orchestration/workers/worker-phase'
import { ORCHESTRATION_WORKER_REVIEW_VERDICTS } from '../../../shared/orchestration/workers/worker-review-verdict'

const CAPABILITIES = [ORCHESTRATION_WORKER_PHASE_RUNTIME_CAPABILITY]

describe('orchestration task-update --phase and --verdict', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  function clientAnswering(updates: unknown[]) {
    const client = new RuntimeClient('/tmp/orca-unused', 1_000, null, null)
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(client, 'call').mockImplementation(async (method: string, params: unknown) => {
      if (method === 'status.get') {
        return {
          id: 'req_status',
          ok: true,
          result: { capabilities: CAPABILITIES },
          _meta: { runtimeId: 'rt' }
        }
      }
      if (method === 'orchestration.taskUpdate') {
        updates.push(params)
        return {
          id: 'req_update',
          ok: true,
          result: { task: { id: 'task_1', status: 'dispatched' }, dispatchId: 'ctx_1' },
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
      const updates: unknown[] = []
      const client = clientAnswering(updates)

      await updateTask(client, [['phase', phase]])

      expect(updates).toHaveLength(1)
      expect(updates[0]).toMatchObject({ phase })
      expect(updates[0]).toHaveProperty('status', undefined)
    }
  )

  it.each(ORCHESTRATION_WORKER_REVIEW_VERDICTS)(
    'accepts --verdict %s as a passive worker update, alone or beside --phase',
    async (verdict) => {
      const updates: unknown[] = []
      const client = clientAnswering(updates)

      await updateTask(client, [['verdict', verdict]])
      await updateTask(client, [
        ['verdict', verdict],
        ['phase', 'review']
      ])

      expect(updates).toHaveLength(2)
      expect(updates[0]).toMatchObject({ verdict })
      expect(updates[1]).toMatchObject({ verdict, phase: 'review' })
    }
  )

  it('rejects a phase outside the allowed list, naming every allowed one', async () => {
    const updates: unknown[] = []
    const client = clientAnswering(updates)

    await expect(updateTask(client, [['phase', 'testing']])).rejects.toMatchObject({
      code: 'invalid_argument',
      message: `invalid phase 'testing', expected one of: ${ORCHESTRATION_WORKER_PHASES.join(', ')}`
    })
    expect(updates).toEqual([])
  })

  it('rejects a verdict outside the allowed list, naming every allowed one', async () => {
    const updates: unknown[] = []
    const client = clientAnswering(updates)

    await expect(updateTask(client, [['verdict', 'maybe']])).rejects.toMatchObject({
      code: 'invalid_argument',
      message: `invalid verdict 'maybe', expected one of: ${ORCHESTRATION_WORKER_REVIEW_VERDICTS.join(', ')}`
    })
    expect(updates).toEqual([])
  })

  it.each([
    ['phase', '--phase'],
    ['verdict', '--verdict']
  ] as const)('refuses %s together with --status', async (flag, spelled) => {
    const updates: unknown[] = []
    const client = clientAnswering(updates)

    await expect(
      updateTask(client, [
        ['id', 'task_1'],
        ['status', 'dispatched'],
        [flag, flag === 'phase' ? 'review' : 'pass']
      ])
    ).rejects.toMatchObject({
      code: 'invalid_argument',
      message: `${spelled} is for passive worker updates and cannot be combined with --status.`
    })
    expect(updates).toEqual([])
  })
})
