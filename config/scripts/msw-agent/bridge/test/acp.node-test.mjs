import { test } from 'node:test'
import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import {
  closeOpenToolCalls,
  createMapperState,
  mapEvent,
  promptToMswContent
} from '../src/acp/event-mapper.mjs'
import { REJECT_REASON, runTurn } from '../src/acp/turn-runner.mjs'
import { createBridge } from '../src/acp/bridge.mjs'
import { EventStream } from '../src/acp/event-stream.mjs'

// An absolute working directory on any host (the bridge rejects relative cwd values).
const PROJ_DIR = resolve(tmpdir(), 'proj')

// ── fixtures (shapes captured from a real MSW 2.0.63 conversation) ───────────

const delta = (content) => ({
  id: `d-${Math.random()}`,
  kind: 'StreamingDeltaEvent',
  source: 'agent',
  content
})
const status = (value) => ({
  id: `s-${Math.random()}`,
  kind: 'ConversationStateUpdateEvent',
  key: 'execution_status',
  value
})
const assistant = (text) => ({
  id: `m-${Math.random()}`,
  kind: 'MessageEvent',
  source: 'agent',
  llm_message: { role: 'assistant', content: [{ type: 'text', text }] }
})
const action = (id, tool_name, act, extra = {}) => ({
  id: `a-${id}`,
  kind: 'ActionEvent',
  source: 'agent',
  tool_name,
  tool_call_id: id,
  action: act,
  thought: [],
  ...extra
})
const observation = (id, text, is_error = false) => ({
  id: `o-${id}`,
  kind: 'ObservationEvent',
  tool_call_id: id,
  observation: { content: [{ type: 'text', text }], is_error }
})

// ── event mapper ─────────────────────────────────────────────────────────────

test('streamed text is emitted once: the closing assistant message does not repeat it', () => {
  const state = createMapperState()
  const out = [delta('Hel'), delta('lo'), assistant('Hello')].flatMap(
    (e) => mapEvent(e, state).updates
  )
  assert.deepEqual(
    out.map((u) => u.content.text),
    ['Hel', 'lo']
  )
})

test('an assistant message that was not streamed is emitted in full', () => {
  const out = mapEvent(assistant('Hello'), createMapperState()).updates
  assert.deepEqual(out, [
    { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Hello' } }
  ])
})

test('tool calls get ACP kinds, titles, locations and diffs', () => {
  const state = createMapperState()
  const view = mapEvent(action('c1', 'file_editor', { command: 'view', path: 'C:\\proj' }), state)
    .updates[0]
  const create = mapEvent(
    action(
      'c2',
      'file_editor',
      { command: 'create', path: 'C:\\proj\\a.txt', file_text: 'hi' },
      { summary: 'Create a.txt' }
    ),
    state
  ).updates[0]
  const run = mapEvent(action('c3', 'terminal', { command: 'npm test\nmore' }), state).updates[0]
  assert.equal(view.kind, 'read')
  assert.deepEqual(view.locations, [{ path: 'C:\\proj' }])
  assert.equal(create.kind, 'edit')
  assert.equal(create.title, 'Create a.txt')
  assert.deepEqual(create.content, [
    { type: 'diff', path: 'C:\\proj\\a.txt', oldText: null, newText: 'hi' }
  ])
  assert.equal(run.kind, 'execute')
  assert.equal(run.title, 'Run: npm test')
})

test('observations complete or fail their tool call; rejections fail it', () => {
  const state = createMapperState()
  mapEvent(action('ok', 'terminal', { command: 'ls' }), state)
  mapEvent(action('bad', 'terminal', { command: 'x' }), state)
  mapEvent(action('rej', 'terminal', { command: 'rm' }), state)
  const ok = mapEvent(observation('ok', 'a.txt'), state).updates[0]
  const bad = mapEvent(observation('bad', 'boom', true), state).updates[0]
  const rej = mapEvent(
    { kind: 'UserRejectObservation', tool_call_id: 'rej', rejection_reason: 'no' },
    state
  ).updates[0]
  assert.equal(ok.status, 'completed')
  assert.equal(ok.content[0].content.text, 'a.txt')
  assert.equal(bad.status, 'failed')
  assert.equal(rej.status, 'failed')
  assert.match(rej.content[0].content.text, /Rejected: no/)
  assert.equal(state.openToolCalls.size, 0)
})

test('the finish tool is hidden and its message is shown as text', () => {
  const out = mapEvent(action('f', 'FinishTool', { message: 'All done' }), createMapperState())
  assert.equal(out.pendingAction, undefined)
  assert.deepEqual(
    out.updates.map((u) => u.sessionUpdate),
    ['agent_message_chunk']
  )
})

test('closeOpenToolCalls fails every unfinished tool call', () => {
  const state = createMapperState()
  mapEvent(action('x', 'terminal', { command: 'sleep' }), state)
  assert.deepEqual(closeOpenToolCalls(state), [
    { sessionUpdate: 'tool_call_update', toolCallId: 'x', status: 'failed' }
  ])
})

test('promptToMswContent converts text, images and embedded resources', () => {
  const out = promptToMswContent([
    { type: 'text', text: 'hi' },
    { type: 'image', data: 'AAA', mimeType: 'image/jpeg' },
    { type: 'resource', resource: { uri: 'file:///a.ts', text: 'code' } }
  ])
  assert.deepEqual(out[0], { type: 'text', text: 'hi' })
  assert.deepEqual(out[1], { type: 'image', image_urls: ['data:image/jpeg;base64,AAA'] })
  assert.match(out[2].text, /<context uri="file:\/\/\/a.ts">\ncode/)
})

// ── turn runner ──────────────────────────────────────────────────────────────

function fakeStream() {
  const listeners = new Set()
  const fatals = new Set()
  return {
    subscribe: (fn, onFatal) => {
      listeners.add(fn)
      if (onFatal) {
        fatals.add(onFatal)
      }
      return () => {
        listeners.delete(fn)
        fatals.delete(onFatal)
      }
    },
    emit: (...events) => events.forEach((e) => listeners.forEach((fn) => fn(e))),
    die: (err) => fatals.forEach((fn) => fn(err))
  }
}

function harness({ answers = [], onSend, permission } = {}) {
  const stream = fakeStream()
  const calls = { confirmations: [], interrupts: 0, updates: [], permissionAsks: 0 }
  const api = {
    sendMessage: async () => onSend?.(stream),
    respondToConfirmation: async (_id, accept, reason) =>
      calls.confirmations.push({ accept, reason }),
    interrupt: async () => {
      calls.interrupts += 1
      stream.emit(status('paused'))
    }
  }
  const requestPermission = async (toolCall) => {
    calls.permissionAsks += 1
    calls.lastAsked = toolCall
    if (permission) {
      return permission(toolCall)
    }
    return { outcome: { outcome: 'selected', optionId: answers.shift() ?? 'allow_once' } }
  }
  const sendUpdate = async (u) => calls.updates.push(u)
  return { stream, api, calls, requestPermission, sendUpdate }
}

const turn = (h, extra = {}) =>
  runTurn({
    api: h.api,
    conversationId: 'c',
    stream: h.stream,
    content: [],
    sendUpdate: h.sendUpdate,
    requestPermission: h.requestPermission,
    alwaysAllowed: new Set(),
    ...extra
  })

test('runTurn asks permission for a confirmation and ends with end_turn', async () => {
  const h = harness({
    onSend: (s) =>
      s.emit(
        status('running'),
        action('c1', 'terminal', { command: 'ls' }),
        status('waiting_for_confirmation')
      )
  })
  const done = turn(h)
  await new Promise((r) => setTimeout(r, 10))
  h.stream.emit(status('running'), observation('c1', 'ok'), status('finished'))
  assert.deepEqual(await done, { stopReason: 'end_turn' })
  assert.deepEqual(h.calls.confirmations, [{ accept: true, reason: undefined }])
})

test('runTurn rejects the MSW confirmation when the user rejects', async () => {
  const h = harness({
    answers: ['reject_once'],
    onSend: (s) =>
      s.emit(
        status('running'),
        action('c1', 'terminal', { command: 'rm -rf x' }),
        status('waiting_for_confirmation')
      )
  })
  const done = turn(h)
  await new Promise((r) => setTimeout(r, 10))
  h.stream.emit({ kind: 'UserRejectObservation', id: 'r', tool_call_id: 'c1' }, status('finished'))
  await done
  assert.deepEqual(h.calls.confirmations, [{ accept: false, reason: REJECT_REASON }])
})

test("runTurn remembers 'always allow' per tool for the rest of the session", async () => {
  const alwaysAllowed = new Set()
  const h = harness({
    answers: ['allow_always'],
    onSend: (s) =>
      s.emit(
        status('running'),
        action('c1', 'terminal', { command: 'a' }),
        status('waiting_for_confirmation')
      )
  })
  const done = turn(h, { alwaysAllowed })
  await new Promise((r) => setTimeout(r, 10))
  h.stream.emit(action('c2', 'terminal', { command: 'b' }), status('waiting_for_confirmation'))
  await new Promise((r) => setTimeout(r, 10))
  h.stream.emit(status('finished'))
  await done
  assert.equal(h.calls.permissionAsks, 1, 'second terminal call is auto-approved')
  assert.equal(h.calls.confirmations.length, 2)
  assert.ok(alwaysAllowed.has('terminal'))
})

test('runTurn ignores a stale terminal status before the turn starts running', async () => {
  const h = harness({
    onSend: (s) =>
      s.emit(status('finished'), status('running'), assistant('hi'), status('finished'))
  })
  const result = await turn(h)
  assert.equal(result.stopReason, 'end_turn')
  assert.equal(h.calls.updates.filter((u) => u.sessionUpdate === 'agent_message_chunk').length, 1)
})

test('runTurn cancels: interrupts MSW, fails open tool calls, returns cancelled', async () => {
  const controller = new AbortController()
  const h = harness({
    onSend: (s) => s.emit(status('running'), action('c1', 'terminal', { command: 'sleep 99' }))
  })
  const done = turn(h, { signal: controller.signal })
  await new Promise((r) => setTimeout(r, 10))
  controller.abort()
  assert.deepEqual(await done, { stopReason: 'cancelled' })
  assert.equal(h.calls.interrupts, 1)
  assert.deepEqual(
    h.calls.confirmations,
    [],
    'no rejection is sent when no confirmation was pending'
  )
  assert.ok(
    h.calls.updates.some(
      (u) =>
        u.sessionUpdate === 'tool_call_update' && u.toolCallId === 'c1' && u.status === 'failed'
    )
  )
})

test('runTurn surfaces an MSW conversation error as a failed request', async () => {
  const h = harness({
    onSend: (s) =>
      s.emit(
        status('running'),
        { kind: 'ConversationErrorEvent', id: 'e', detail: 'quota exceeded' },
        status('error')
      )
  })
  await assert.rejects(turn(h), /MSW Agent error: quota exceeded/)
})

const tick = () => new Promise((r) => setTimeout(r, 10))

test('cancel while a permission request is pending rejects the MSW confirmation and never accepts', async () => {
  const controller = new AbortController()
  let release
  const h = harness({
    onSend: (s) =>
      s.emit(
        status('running'),
        action('c1', 'terminal', { command: 'rm -rf x' }),
        status('waiting_for_confirmation')
      ),
    permission: () => new Promise((r) => (release = r)) // the user has not clicked yet
  })
  const done = turn(h, { signal: controller.signal })
  await tick()
  controller.abort()
  release({ outcome: { outcome: 'selected', optionId: 'allow_once' } }) // the click lands after Stop
  assert.deepEqual(await done, { stopReason: 'cancelled' })
  assert.deepEqual(
    h.calls.confirmations,
    [{ accept: false, reason: REJECT_REASON }],
    'only the cancel-time rejection; the late allow never reaches MSW'
  )
  assert.equal(h.calls.interrupts, 1, 'the rejection is immediately followed by an interrupt')
})

test('cancel while a confirmation is pending ends the turn fast, without the 10 s settle', async () => {
  const controller = new AbortController()
  const h = harness({
    onSend: (s) =>
      s.emit(
        status('running'),
        action('c1', 'terminal', { command: 'rm -rf x' }),
        status('waiting_for_confirmation')
      ),
    permission: () => new Promise(() => {}) // the user never clicks
  })
  const done = turn(h, { signal: controller.signal })
  await tick()
  const startedAt = Date.now()
  controller.abort()
  assert.deepEqual(await done, { stopReason: 'cancelled' })
  const elapsed = Date.now() - startedAt
  assert.ok(elapsed < 5_000, `resolved in ${elapsed} ms; the settle backstop would take 10 s`)
  assert.deepEqual(h.calls.confirmations, [{ accept: false, reason: REJECT_REASON }])
  assert.equal(h.calls.interrupts, 1)
})

test('a cancel after the confirmation was already answered does not reject again', async () => {
  const controller = new AbortController()
  const h = harness({
    answers: ['allow_once'],
    onSend: (s) =>
      s.emit(
        status('running'),
        action('c1', 'terminal', { command: 'ls' }),
        status('waiting_for_confirmation')
      )
  })
  const done = turn(h, { signal: controller.signal })
  await tick() // the user allowed; the confirmation was answered and MSW resumed
  h.stream.emit(status('running'))
  await tick()
  controller.abort()
  assert.deepEqual(await done, { stopReason: 'cancelled' })
  assert.deepEqual(
    h.calls.confirmations.map((c) => c.accept),
    [true],
    'no stale rejection after the confirmation was answered'
  )
  assert.equal(h.calls.interrupts, 1)
})

test('auto mode: only the call that is actually waiting is asked about, not earlier finished ones', async () => {
  const h = harness({
    onSend: (s) =>
      s.emit(
        status('running'),
        action('safe', 'read_file', { path: 'a' }),
        observation('safe', 'ok'), // ran without confirmation
        action('risky', 'terminal', { command: 'rm x' }),
        status('waiting_for_confirmation')
      )
  })
  const done = turn(h)
  await tick()
  h.stream.emit(observation('risky', 'ok'), status('finished'))
  await done
  assert.equal(h.calls.permissionAsks, 1)
  assert.equal(h.calls.lastAsked.toolCallId, 'risky')
  assert.ok(
    !h.calls.updates.some((u) => u.toolCallId === 'safe' && u.status === 'in_progress'),
    'finished call is not reopened'
  )
})

test('a confirmation with no matching tool call is asked generically, never approved silently', async () => {
  const h = harness({
    answers: ['reject_once'],
    onSend: (s) => s.emit(status('running'), status('waiting_for_confirmation'))
  })
  const done = turn(h)
  await tick()
  h.stream.emit(status('finished'))
  await done
  assert.equal(h.calls.permissionAsks, 1)
  assert.match(h.calls.lastAsked.title, /asks to continue/)
  assert.deepEqual(h.calls.confirmations, [{ accept: false, reason: REJECT_REASON }])
})

test('a lost event stream fails the turn and interrupts MSW instead of hanging', async () => {
  const h = harness({ onSend: (s) => s.emit(status('running')) })
  const done = turn(h)
  await tick()
  h.stream.die(new Error('Lost the connection to the MSW engine'))
  await assert.rejects(done, /Lost the connection/)
  assert.equal(h.calls.interrupts, 1)
})

test("two turns over one stream: turn 1's trailing idle does not end turn 2 early", async () => {
  let sends = 0
  const h = harness({
    onSend: (s) => {
      sends += 1
      if (sends === 1) {
        s.emit(
          status('running'),
          action('c1', 'file_editor', { command: 'create', path: 'two.txt', file_text: 'hello' }),
          status('waiting_for_confirmation')
        )
      }
      // turn 2's events are driven by hand below
    }
  })
  const first = turn(h)
  await tick()
  h.stream.emit(observation('c1', 'created'), assistant('DONE1'), status('finished'))
  assert.deepEqual(await first, { stopReason: 'end_turn' })

  const second = turn(h) // same stream, fresh mapper state
  h.stream.emit(status('idle')) // turn 1's trailing status lands after turn 2 subscribed, before its running
  await tick()
  h.stream.emit(
    status('running'),
    action('c2', 'file_editor', { command: 'str_replace', path: 'two.txt' }),
    status('waiting_for_confirmation')
  )
  await tick()
  h.stream.emit(observation('c2', 'updated'), assistant('DONE2'), status('finished'))
  assert.deepEqual(await second, { stopReason: 'end_turn' })
  const text = h.calls.updates
    .filter((u) => u.sessionUpdate === 'agent_message_chunk')
    .map((u) => u.content.text)
    .join('')
  assert.equal((text.match(/DONE1/g) ?? []).length, 1, 'turn 1 text appears once')
  assert.equal((text.match(/DONE2/g) ?? []).length, 1, 'turn 2 text appears once')
  assert.equal(h.calls.permissionAsks, 2, 'both turns asked for their edit')
})

// ── event stream (fake WebSocket) ────────────────────────────────────────────

class FakeSocket {
  static all = []
  constructor(url) {
    this.url = url
    this.sent = []
    FakeSocket.all.push(this)
    setTimeout(() => this.onopen?.(), 0)
  }
  send(data) {
    this.sent.push(JSON.parse(data))
  }
  close() {}
  push(...events) {
    events.forEach((e) => this.onmessage?.({ data: JSON.stringify(e) }))
  }
  drop(code = 1006) {
    this.onclose?.({ code })
  }
}

test('EventStream authenticates in the first message and keeps the key out of the URL', async () => {
  FakeSocket.all = []
  const stream = new EventStream('ws://h/sockets/events/c?resend_mode=all', {
    sessionApiKey: 'secret',
    WebSocketImpl: FakeSocket
  })
  await stream.open()
  assert.ok(!FakeSocket.all[0].url.includes('secret'))
  assert.deepEqual(FakeSocket.all[0].sent, [{ type: 'auth', session_api_key: 'secret' }])
  stream.close()
})

test('EventStream drops events replayed after a reconnect but delivers new ones', async () => {
  FakeSocket.all = []
  const got = []
  const stream = new EventStream('ws://h', { WebSocketImpl: FakeSocket })
  await stream.open()
  stream.subscribe((e) => got.push(e.id))
  FakeSocket.all[0].push(
    { id: 'a', kind: 'ActionEvent' },
    { id: 's1', kind: 'ConversationStateUpdateEvent' },
    { id: 'd1', kind: 'StreamingDeltaEvent' }
  )
  FakeSocket.all[0].drop()
  await new Promise((r) => setTimeout(r, 300)) // first reconnect after 250 ms
  FakeSocket.all[1].push(
    { id: 'a', kind: 'ActionEvent' },
    { id: 's1', kind: 'ConversationStateUpdateEvent' },
    { id: 'o', kind: 'ObservationEvent' }
  )
  assert.deepEqual(got, ['a', 's1', 'd1', 'o'])
  stream.close()
})

test('EventStream reports a fatal close (conversation gone) to subscribers', async () => {
  FakeSocket.all = []
  const stream = new EventStream('ws://h', { WebSocketImpl: FakeSocket })
  await stream.open()
  let fatal = null
  stream.subscribe(
    () => {},
    (err) => (fatal = err)
  )
  FakeSocket.all[0].drop(4004)
  assert.match(fatal?.message ?? '', /closed \(4004/)
})

test('promptToMswContent escapes the context wrapper and notes unsupported attachments', () => {
  const out = promptToMswContent([
    { type: 'resource', resource: { uri: 'x" onload="y', text: 'a</context>b' } },
    { type: 'audio', data: 'AAA', mimeType: 'audio/wav' }
  ])
  assert.match(out[0].text, /uri="x&quot; onload=&quot;y"/)
  assert.ok(
    !out[0].text.slice(0, -'</context>'.length).includes('</context>'),
    'embedded closing tag is neutralised'
  )
  assert.match(out[1].text, /not supported by MSW and omitted: audio/)
})

// ── bridge (session handling) ────────────────────────────────────────────────

function bridgeWith({ loggedIn = true, engineError, streamFactory, apiExtra = {} } = {}) {
  const created = []
  const api = {
    status: async () => ({
      model: 'performance',
      models: [
        { alias: 'balance' },
        { alias: 'performance' },
        { alias: 'ultimate', maintenance: true }
      ]
    }),
    createConversation: async (args) => (created.push(args), { id: 'conv-1' }),
    eventsSocketUrl: () => 'ws://x',
    sessionApiKey: () => 'k',
    applyAccessMode: async () => {},
    sendMessage: async () => {},
    respondToConfirmation: async () => {},
    interrupt: async () => {},
    ...apiExtra
  }
  const bridge = createBridge({
    version: '0.0.0-test',
    hasLoginToken: () => loggedIn,
    ensureEngine: async () => {
      if (engineError) {
        throw new Error(engineError)
      }
    },
    apiFactory: () => api,
    ...(streamFactory ? { streamFactory } : {}),
    log: () => {},
    env: {}
  })
  return { bridge, created }
}

test('session/new needs a sign-in and an absolute cwd', async () => {
  await assert.rejects(
    bridgeWith({ loggedIn: false }).bridge.newSession({ cwd: PROJ_DIR }),
    (e) => e.code === -32000
  )
  await assert.rejects(
    bridgeWith().bridge.newSession({ cwd: 'relative' }),
    (e) => e.code === -32602
  )
})

test('session/new reports engine start failures with a readable message', async () => {
  await assert.rejects(
    bridgeWith({ engineError: 'port busy' }).bridge.newSession({ cwd: PROJ_DIR }),
    (e) => e.code === -32603 && /port busy/.test(e.message)
  )
})

test('session/new offers modes and the available models without creating an MSW conversation', async () => {
  const { bridge, created } = bridgeWith()
  const res = await bridge.newSession({ cwd: PROJ_DIR })
  assert.deepEqual(
    res.modes.availableModes.map((m) => m.id),
    ['ask', 'auto', 'full']
  )
  assert.equal(res.modes.currentModeId, 'ask')
  assert.equal(res.configOptions[0].currentValue, 'performance')
  assert.deepEqual(
    res.configOptions[0].options.map((o) => o.value),
    ['balance', 'performance'],
    'models under maintenance are hidden'
  )
  assert.equal(created.length, 0, 'conversation is created lazily on the first prompt')
})

test('initialize advertises session delete and close', () => {
  const { bridge } = bridgeWith()
  assert.deepEqual(bridge.initialize().agentCapabilities.sessionCapabilities, {
    delete: {},
    close: {}
  })
})

test('session/new also exposes the permission mode as a config option', async () => {
  const { bridge } = bridgeWith()
  const res = await bridge.newSession({ cwd: PROJ_DIR })
  const mode = res.configOptions.find((o) => o.id === 'mode')
  assert.equal(mode.category, 'mode')
  assert.equal(mode.type, 'select')
  assert.equal(mode.currentValue, 'ask')
  assert.deepEqual(
    mode.options.map((o) => ({ value: o.value, name: o.name })),
    [
      { value: 'ask', name: 'Ask' },
      { value: 'auto', name: 'Auto' },
      { value: 'full', name: 'Full access' }
    ],
    'same ids and names as availableModes'
  )
  assert.ok(
    mode.options.every((o) => typeof o.description === 'string' && o.description.length),
    'descriptions carried over'
  )
})

test('set_config_option with configId mode applies the access mode like set_mode', async () => {
  const applied = []
  const { bridge } = bridgeWith({
    apiExtra: { applyAccessMode: async (id, mode) => applied.push([id, mode]) }
  })
  const { sessionId } = await bridge.newSession({ cwd: PROJ_DIR })
  bridge.sessions.get(sessionId).conversationId = 'conv-9' // simulate an existing conversation
  const res = await bridge.setConfigOption({ sessionId, configId: 'mode', value: 'full' })
  assert.deepEqual(applied, [['conv-9', 'full']])
  assert.equal(bridge.sessions.get(sessionId).mode, 'full')
  const mode = res.configOptions.find((o) => o.id === 'mode')
  assert.equal(mode.currentValue, 'full')
  assert.ok(
    res.configOptions.some((o) => o.id === 'model'),
    'the reply carries both options'
  )
  await assert.rejects(
    bridge.setConfigOption({ sessionId, configId: 'mode', value: 'yolo' }),
    (e) => e.code === -32602
  )
})

test('set_mode validates the mode and close drops the session', async () => {
  const { bridge } = bridgeWith()
  const { sessionId } = await bridge.newSession({ cwd: PROJ_DIR })
  await bridge.setMode({ sessionId, modeId: 'full' })
  assert.equal(bridge.sessions.get(sessionId).mode, 'full')
  await assert.rejects(bridge.setMode({ sessionId, modeId: 'yolo' }), (e) => e.code === -32602)
  bridge.closeSession({ sessionId })
  assert.equal(bridge.sessions.has(sessionId), false)
})

test('a failed event-stream connection keeps the conversation, so a retry does not create another one', async () => {
  let attempts = 0
  const { bridge, created } = bridgeWith({
    streamFactory: () => ({
      open: async () => {
        attempts += 1
        throw new Error('refused')
      },
      close() {}
    })
  })
  const { sessionId } = await bridge.newSession({ cwd: PROJ_DIR })
  const client = { notify: async () => {}, request: async () => ({}) }
  await assert.rejects(
    bridge.prompt({ sessionId, prompt: [{ type: 'text', text: 'hi' }] }, client),
    /refused/
  )
  await assert.rejects(
    bridge.prompt({ sessionId, prompt: [{ type: 'text', text: 'hi' }] }, client),
    /refused/
  )
  assert.equal(created.length, 1)
  assert.equal(attempts, 2)
})

test('initialize refuses an MSW_AGENT_HOME that MSW cannot use', () => {
  const bridge = createBridge({
    version: 'x',
    env: { MSW_AGENT_HOME: 'D:\\elsewhere' },
    log: () => {}
  })
  assert.throws(
    () => bridge.initialize(),
    (e) => e.code === -32603 && /MSW_AGENT_HOME/.test(e.message)
  )
})

// ── shutdown while a turn is running ─────────────────────────────────────────

const neverAnsweringClient = { notify: async () => {}, request: () => new Promise(() => {}) }

test('shutdown while a confirmation is pending sends the rejection before it resolves', async () => {
  const calls = { confirmations: [], interrupts: 0 }
  const stream = fakeStream()
  const { bridge } = bridgeWith({
    streamFactory: () => ({ ...stream, open: async () => {}, close: () => {} }),
    apiExtra: {
      sendMessage: async () =>
        stream.emit(
          status('running'),
          action('c1', 'terminal', { command: 'rm x' }),
          status('waiting_for_confirmation')
        ),
      respondToConfirmation: async (_id, accept, reason) =>
        calls.confirmations.push({ accept, reason }),
      interrupt: async () => {
        calls.interrupts += 1
        stream.emit(status('paused'))
      }
    }
  })
  const { sessionId } = await bridge.newSession({ cwd: PROJ_DIR })
  const promptDone = bridge.prompt(
    { sessionId, prompt: [{ type: 'text', text: 'hi' }] },
    neverAnsweringClient
  )
  await tick() // the turn is waiting for the client's permission answer
  await bridge.shutdown()
  assert.deepEqual(
    calls.confirmations,
    [{ accept: false, reason: REJECT_REASON }],
    'the pending confirmation was rejected before shutdown resolved'
  )
  assert.ok(
    calls.confirmations.every((c) => c.accept !== true),
    'never accept'
  )
  assert.equal(calls.interrupts, 1)
  assert.deepEqual(await promptDone, { stopReason: 'cancelled' })
})

test('shutdown mid-run interrupts MSW without rejecting anything', async () => {
  const calls = { confirmations: [], interrupts: 0 }
  const stream = fakeStream()
  const { bridge } = bridgeWith({
    streamFactory: () => ({ ...stream, open: async () => {}, close: () => {} }),
    apiExtra: {
      sendMessage: async () => stream.emit(status('running')),
      respondToConfirmation: async (_id, accept, reason) =>
        calls.confirmations.push({ accept, reason }),
      interrupt: async () => {
        calls.interrupts += 1
        stream.emit(status('paused'))
      }
    }
  })
  const { sessionId } = await bridge.newSession({ cwd: PROJ_DIR })
  const promptDone = bridge.prompt(
    { sessionId, prompt: [{ type: 'text', text: 'hi' }] },
    neverAnsweringClient
  )
  await tick()
  await bridge.shutdown()
  assert.deepEqual(calls.confirmations, [], 'nothing to reject when no confirmation was pending')
  assert.equal(calls.interrupts, 1)
  assert.deepEqual(await promptDone, { stopReason: 'cancelled' })
})
