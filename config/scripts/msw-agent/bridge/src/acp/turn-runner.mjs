/**
 * Run one ACP prompt turn against an MSW conversation: send the message,
 * translate the event stream into session updates, turn MSW confirmation
 * requests into ACP permission requests, and resolve with a stop reason.
 *
 * Safety rules:
 * - A confirmation is never approved without an explicit user answer. Once the
 *   turn is cancelled it is answered with a rejection (never an accept), so the
 *   pending tool cannot run: MSW would otherwise execute it as an implicit
 *   confirmation on the next run, because /interrupt and /pause are no-ops
 *   while it waits for the answer.
 * - A turn that ends early (cancel, error, lost stream) interrupts MSW so the
 *   agent does not keep running unattended.
 */
import {
  closeOpenToolCalls,
  createMapperState,
  isTerminalStatus,
  mapEvent
} from './event-mapper.mjs'

const CANCEL_SETTLE_TIMEOUT_MS = 10_000
// Cancel while MSW waits for a confirmation: reject it and stop MSW, let the
// rejection observations reach the client, then end the turn. All in well
// under CANCEL_SETTLE_TIMEOUT_MS, which stays as the backstop only.
const CANCEL_STOP_GRACE_MS = 250
export const REJECT_REASON = 'Rejected by the user in Orca'

export const PERMISSION_OPTIONS = Object.freeze([
  { optionId: 'allow_once', name: 'Allow', kind: 'allow_once' },
  { optionId: 'allow_always', name: 'Always allow this tool in this chat', kind: 'allow_always' },
  { optionId: 'reject_once', name: 'Reject', kind: 'reject_once' }
])

const CANCELLED = Symbol('cancelled')

/**
 * @param {object} p
 * @param {object} p.api          msw-api client
 * @param {string} p.conversationId
 * @param {import("./event-stream.mjs").EventStream} p.stream
 * @param {Array} p.content       MSW message content
 * @param {(update) => Promise<void>} p.sendUpdate     ACP session/update sender
 * @param {(toolCall, options) => Promise<object>} p.requestPermission  ACP request_permission
 * @param {Set<string>} p.alwaysAllowed  tool names the user allowed for the session
 * @param {AbortSignal} [p.signal] aborted by session/cancel
 * @param {(msg: string) => void} [p.log]
 */
export function runTurn({
  api,
  conversationId,
  stream,
  content,
  sendUpdate,
  requestPermission,
  alwaysAllowed,
  signal,
  log = () => {}
}) {
  const state = createMapperState()
  let unconfirmed = [] // tool calls MSW may still ask about
  // True while MSW sits in waiting_for_confirmation and we have not answered it.
  // In that state /interrupt and /pause are no-ops, and MSW's next run would
  // execute the pending action as an implicit confirmation — so a cancel must
  // reject the confirmation instead (see stopAfterCancel).
  let awaitingConfirmation = false
  let sawRunning = false
  let lastError = null
  let queue = Promise.resolve()
  let finished = false
  let cancelTimer = null
  let genericConfirmations = 0
  let settle
  const done = new Promise((resolve, reject) => (settle = { resolve, reject }))

  const interrupt = () =>
    api.interrupt(conversationId).catch((err) => log(`interrupt failed: ${err.message}`))
  const isOver = () => finished || Boolean(signal?.aborted)

  /** Resolves with the client's answer, or CANCELLED as soon as the turn is cancelled. */
  const askOrCancel = (toolCall) => {
    if (signal?.aborted) {
      return Promise.resolve(CANCELLED)
    }
    let onAbort
    const aborted = new Promise((resolve) => {
      onAbort = () => resolve(CANCELLED)
      signal?.addEventListener('abort', onAbort, { once: true })
    })
    return Promise.race([requestPermission(toolCall, PERMISSION_OPTIONS), aborted]).finally(() =>
      signal?.removeEventListener('abort', onAbort)
    )
  }

  async function finish(result) {
    if (finished) {
      return
    }
    finished = true
    clearTimeout(cancelTimer)
    unsubscribe()
    signal?.removeEventListener('abort', onAbort)
    if (result instanceof Error) {
      await interrupt()
    }
    for (const update of closeOpenToolCalls(state)) {
      await sendUpdate(update).catch(() => {})
    }
    if (result instanceof Error) {
      settle.reject(result)
    } else {
      settle.resolve(result)
    }
  }

  async function confirmPending() {
    // Only calls that have not produced a result yet can be waiting (auto mode runs safe ones unasked).
    const pending = unconfirmed.filter((call) => state.openToolCalls.has(call.toolCallId))
    unconfirmed = []
    const toAsk = pending.filter((call) => !alwaysAllowed.has(call.toolName))
    if (pending.length === 0) {
      // MSW wants a confirmation we cannot attribute to a tool call: ask generically, never approve silently.
      genericConfirmations += 1
      toAsk.push({
        toolCallId: `msw-confirmation-${genericConfirmations}`,
        title: 'MSW Agent asks to continue',
        kind: 'other',
        toolName: null
      })
    }
    let accept = true
    for (const call of toAsk) {
      const answer = await askOrCancel({
        toolCallId: call.toolCallId,
        title: call.title,
        kind: call.kind,
        status: 'pending'
      })
      if (answer === CANCELLED || isOver()) {
        return
      } // cancel path: the interrupt stops MSW; do not answer it
      const option = answer?.outcome?.outcome === 'selected' ? answer.outcome.optionId : null
      if (option === 'allow_always' && call.toolName) {
        alwaysAllowed.add(call.toolName)
      }
      if (option !== 'allow_once' && option !== 'allow_always') {
        accept = false
        break
      }
    }
    if (isOver()) {
      return
    }
    await api.respondToConfirmation(conversationId, accept, accept ? undefined : REJECT_REASON)
    awaitingConfirmation = false // answered: MSW left (or is leaving) the waiting state
    if (accept) {
      for (const call of pending) {
        await sendUpdate({
          sessionUpdate: 'tool_call_update',
          toolCallId: call.toolCallId,
          status: 'in_progress'
        })
      }
    }
  }

  async function handle(event) {
    if (finished) {
      return
    }
    const mapped = mapEvent(event, state)
    for (const update of mapped.updates) {
      await sendUpdate(update)
    }
    if (mapped.pendingAction) {
      unconfirmed.push(mapped.pendingAction)
    }
    if (mapped.error) {
      lastError = mapped.error
    }
    if (!mapped.status) {
      return
    }
    if (mapped.status === 'waiting_for_confirmation') {
      awaitingConfirmation = true
      return signal?.aborted ? undefined : confirmPending()
    }
    awaitingConfirmation = false // any other status means MSW is no longer waiting for an answer
    if (mapped.status === 'running') {
      sawRunning = true
      if (signal?.aborted) {
        await interrupt()
      } // cancel raced the start of the run
      return
    }
    if (!sawRunning || !isTerminalStatus(mapped.status)) {
      return
    }
    if (signal?.aborted || mapped.status === 'paused') {
      return finish({ stopReason: 'cancelled' })
    }
    if (mapped.status === 'error') {
      return finish(new Error(`MSW Agent error: ${lastError ?? 'the conversation failed'}`))
    }
    if (mapped.status === 'stuck') {
      await sendUpdate({
        sessionUpdate: 'agent_message_chunk',
        content: {
          type: 'text',
          text: '\n\n(MSW stopped this turn: the agent appeared to be stuck in a loop.)'
        }
      })
    }
    return finish({ stopReason: 'end_turn' })
  }

  const unsubscribe = stream.subscribe(
    (event) => {
      queue = queue.then(() => handle(event)).catch((err) => finish(err))
    },
    (err) => void finish(err)
  )

  /** Cancel cleanup. While MSW waits for a confirmation, /interrupt and /pause are
   * no-ops (the conversation stays in waiting_for_confirmation) and a later run
   * would execute the pending action as an implicit confirmation. So reject the
   * confirmation outright, immediately stop MSW, and end the turn without waiting
   * for a status event MSW never sends in that state. */
  async function stopAfterCancel() {
    if (!awaitingConfirmation) {
      return void interrupt()
    } // mid-run cancel: wait for MSW's "paused"; the settle timer backs it up
    awaitingConfirmation = false
    try {
      await api.respondToConfirmation(conversationId, false, REJECT_REASON) // never accept: the pending tool must not run
      await api.interrupt(conversationId) // stop MSW right after the rejection, before the agent can take another step
      await new Promise((r) => setTimeout(r, CANCEL_STOP_GRACE_MS)) // let the rejection observations reach the client
    } catch (err) {
      log(`cancel cleanup failed: ${err.message}`)
    }
    void finish({ stopReason: 'cancelled' })
  }

  const onAbort = () => {
    void stopAfterCancel()
    // Backstop: MSW normally reports "paused"; do not hang if it never does.
    cancelTimer = setTimeout(
      () => void finish({ stopReason: 'cancelled' }),
      CANCEL_SETTLE_TIMEOUT_MS
    )
  }
  if (signal?.aborted) {
    void finish({ stopReason: 'cancelled' })
    return done
  }
  signal?.addEventListener('abort', onAbort, { once: true })

  api.sendMessage(conversationId, content).catch((err) => finish(err))
  return done
}
