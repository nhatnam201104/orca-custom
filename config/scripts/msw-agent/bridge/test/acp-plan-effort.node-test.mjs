import { test } from 'node:test'
import assert from 'node:assert/strict'
import { closeOpenToolCalls, createMapperState, mapEvent } from '../src/acp/event-mapper.mjs'
import { PROJ_DIR, action, bridgeWith, harness, status, tick, turn } from './acp-test-fixtures.mjs'

// ── task_tracker plan → Orca update_plan ─────────────────────────────────────

const task = (title, s) => ({ title, status: s })
const planObservation = (id, taskList, command = 'plan') => ({
  id: `o-${id}`,
  kind: 'ObservationEvent',
  tool_call_id: id,
  observation: {
    content: [{ type: 'text', text: 'ok' }],
    is_error: false,
    command,
    task_list: taskList
  }
})

test('task_tracker plan maps to update_plan, preserves empty lists, and excludes view or failed updates', () => {
  const state = createMapperState()
  const opened = mapEvent(
    action('p1', 'task_tracker', {
      command: 'plan',
      task_list: [task('Read', 'todo'), task('Edit', 'in_progress'), task('Test', 'done')]
    }),
    state
  )
  const call = opened.updates[0]
  assert.equal(call.sessionUpdate, 'tool_call')
  assert.equal(call.name, 'update_plan')
  assert.equal(call.title, 'Update task list')
  assert.deepEqual(call.rawInput, {
    plan: [
      { step: 'Read', status: 'pending' },
      { step: 'Edit', status: 'in_progress' },
      { step: 'Test', status: 'completed' }
    ]
  })
  assert.equal(opened.pendingAction?.toolName, 'task_tracker')
  assert.ok(state.openToolCalls.has('p1'))

  const applied = mapEvent(
    planObservation('p1', [
      task('Read', 'done'),
      task('Edit', 'done'),
      task('Test', 'in_progress')
    ]),
    state
  ).updates[0]
  assert.equal(applied.name, 'update_plan')
  assert.equal(applied.status, 'completed')
  assert.deepEqual(
    applied.rawInput.plan.map((e) => e.status),
    ['completed', 'completed', 'in_progress']
  )

  // Empty list must pass through as { plan: [] } so Orca clears the dock.
  mapEvent(action('p2', 'task_tracker', { command: 'plan', task_list: [] }), state)
  assert.deepEqual(mapEvent(planObservation('p2', []), state).updates[0].rawInput, { plan: [] })

  // `view` stays a plain tool call; rejected/interrupted plan calls fail without a snapshot.
  assert.equal(
    mapEvent(action('v1', 'task_tracker', { command: 'view' }), state).updates[0].name,
    undefined
  )
  assert.equal(
    mapEvent(planObservation('v1', [task('A', 'todo')], 'view'), state).updates[0].name,
    undefined
  )

  mapEvent(action('p3', 'task_tracker', { command: 'plan', task_list: [task('A', 'todo')] }), state)
  const failed = mapEvent({ kind: 'UserRejectObservation', tool_call_id: 'p3' }, state).updates[0]
  assert.equal(failed.name, 'update_plan')
  assert.equal(failed.status, 'failed')
  assert.equal(failed.rawInput, undefined)

  mapEvent(action('p4', 'task_tracker', { command: 'plan', task_list: [task('B', 'todo')] }), state)
  const aborted = closeOpenToolCalls(state)
  assert.deepEqual(aborted, [
    { sessionUpdate: 'tool_call_update', toolCallId: 'p4', name: 'update_plan', status: 'failed' }
  ])
})

test('a batch with a plan call asks permission for every tool in the batch', async () => {
  const h = harness({
    onSend: (s) =>
      s.emit(
        status('running'),
        action('g1', 'grep', { pattern: 'x' }),
        action('p1', 'task_tracker', { command: 'plan', task_list: [task('A', 'todo')] }),
        status('waiting_for_confirmation')
      )
  })
  const done = turn(h)
  await tick()
  h.stream.emit(status('finished'))
  await done
  assert.equal(h.calls.permissionAsks, 2)
  assert.deepEqual(h.calls.confirmations, [{ accept: true, reason: undefined }])
})

// ── effort validation and model-effort catalog round-trip ────────────────────

test('effort config option validates against the active model and updates on model switch', async () => {
  const posted = []
  const models = [
    {
      alias: 'performance',
      effortOptions: [
        { value: 'low', label: 'Low' },
        { value: 'high', label: 'High' }
      ]
    },
    {
      alias: 'ultimate',
      effortOptions: [
        { value: 'low', label: 'Low' },
        { value: 'high', label: 'High' },
        { value: 'max', label: 'Max', warning: '2x usage' }
      ]
    }
  ]
  const { bridge } = bridgeWith({
    apiExtra: {
      status: async () => ({ model: 'performance', effort: 'high', models }),
      setEffort: async (effort, conv) => {
        posted.push(['effort', effort, conv])
        return { model: 'performance', effort, models }
      },
      setModel: async (model) => {
        posted.push(['model', model])
        return { model, effort: 'high', models }
      }
    }
  })
  const { sessionId } = await bridge.newSession({ cwd: PROJ_DIR })
  bridge.sessions.get(sessionId).conversationId = 'conv-9'

  // Invalid effort for `performance` is rejected before reaching MSW.
  await assert.rejects(
    bridge.setConfigOption({ sessionId, configId: 'effort', value: 'max' }),
    (e) => e.code === -32602 && /effort: max/.test(e.message)
  )
  assert.equal(posted.length, 0)

  const afterEffort = await bridge.setConfigOption({ sessionId, configId: 'effort', value: 'low' })
  assert.deepEqual(posted, [['effort', 'low', 'conv-9']])
  assert.equal(afterEffort.configOptions.find((o) => o.id === 'effort').currentValue, 'low')

  // Switching to `ultimate` replaces the offered effort list with ultimate's options.
  const afterModel = await bridge.setConfigOption({
    sessionId,
    configId: 'model',
    value: 'ultimate'
  })
  const effortOpt = afterModel.configOptions.find((o) => o.id === 'effort')
  assert.deepEqual(
    effortOpt.options.map((o) => o.value),
    ['low', 'high', 'max']
  )
  assert.equal(effortOpt.options[2].description, '2x usage')
})
