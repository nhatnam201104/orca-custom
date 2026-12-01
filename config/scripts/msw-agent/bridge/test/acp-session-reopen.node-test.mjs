import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PROJ_DIR, bridgeWith } from './acp-test-fixtures.mjs'
import { createMemorySessionStore } from '../src/session-store.mjs'

const openStream = () => ({ open: async () => {}, close() {} })

test('a chat reopens in a new bridge process on its MSW conversation; delete makes it unreachable', async () => {
  const sessionStore = createMemorySessionStore()
  const first = bridgeWith({ sessionStore, streamFactory: openStream }).bridge
  const { sessionId } = await first.newSession({ cwd: PROJ_DIR })
  assert.equal(
    sessionStore.get(sessionId),
    null,
    'a chat without a conversation has nothing to reopen'
  )
  first.sessions.get(sessionId).conversationId = 'conv-9'
  await first.setMode({ sessionId, modeId: 'full' })

  const opened = []
  const second = bridgeWith({
    sessionStore,
    streamFactory: (url) => (opened.push(url), openStream()),
    apiExtra: { eventsSocketUrl: (id) => `ws://x/${id}` }
  }).bridge
  const res = await second.loadSession({ sessionId, cwd: PROJ_DIR })
  assert.equal(res.modes.currentModeId, 'full')
  assert.equal(second.sessions.get(sessionId).conversationId, 'conv-9')
  assert.deepEqual(opened, ['ws://x/conv-9'], 'the event stream is open before the next prompt')

  second.deleteSession({ sessionId })
  await assert.rejects(
    bridgeWith({ sessionStore, streamFactory: openStream }).bridge.loadSession({
      sessionId,
      cwd: PROJ_DIR
    }),
    (e) => e.code === -32002
  )
})

test('a chat whose MSW conversation cannot be reopened is reported as not found, not left half-open', async () => {
  const sessionStore = createMemorySessionStore()
  sessionStore.put('s1', { cwd: PROJ_DIR, conversationId: 'gone', mode: 'ask' })
  const { bridge } = bridgeWith({
    sessionStore,
    streamFactory: () => ({
      open: async () => {
        throw new Error('refused')
      },
      close() {}
    })
  })
  await assert.rejects(
    bridge.loadSession({ sessionId: 's1', cwd: PROJ_DIR }),
    (e) => e.code === -32002
  )
  assert.equal(bridge.sessions.has('s1'), false)
})
