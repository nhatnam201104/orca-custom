/**
 * One long-lived WebSocket subscription to a conversation's MSW event stream.
 *
 * - Authenticates with MSW's first-message auth, so the session key never
 *   appears in a URL, log line or error message.
 * - Reconnects after an unexpected close. Each connection asks for a full
 *   resend; MSW replays only *persisted* events (never StreamingDeltaEvents),
 *   and those carry unique ids, so already-delivered ids are dropped. Ids of
 *   streaming deltas are not remembered (they are never replayed), which keeps
 *   memory bounded; a FIFO cap guards very long sessions.
 * - Gives up (fatal) on an auth/not-found close or after the stream has been
 *   down for FATAL_AFTER_MS, so a turn waiting on it fails instead of hanging.
 */

const RECONNECT_DELAYS_MS = [250, 500, 1_000, 2_000, 5_000]
const OPEN_TIMEOUT_MS = 15_000
const FATAL_AFTER_MS = 60_000
const MAX_REMEMBERED_IDS = 50_000
const NEVER_REPLAYED_KINDS = new Set(['StreamingDeltaEvent'])
const FATAL_CLOSE_CODES = new Set([4001, 4004])

export class EventStream {
  #url
  #sessionApiKey
  #WebSocketImpl
  #ws = null
  #seen = new Set()
  #listeners = new Set()
  #fatalListeners = new Set()
  #closed = false
  #attempt = 0
  #downSince = null

  constructor(url, { sessionApiKey = null, WebSocketImpl = globalThis.WebSocket } = {}) {
    this.#url = url
    this.#sessionApiKey = sessionApiKey
    this.#WebSocketImpl = WebSocketImpl
  }

  /** Resolves once the first connection is open; rejects (and closes) on failure or timeout. */
  open() {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.close()
        reject(new Error('Timed out connecting to the MSW event stream'))
      }, OPEN_TIMEOUT_MS)
      this.#connect({
        onOpen: () => {
          clearTimeout(timer)
          resolve()
        },
        onFirstFailure: (err) => {
          clearTimeout(timer)
          this.close()
          reject(err)
        }
      })
    })
  }

  /** Subscribe to events; `onFatal(err)` fires if the stream is lost for good. Returns an unsubscribe function. */
  subscribe(listener, onFatal) {
    this.#listeners.add(listener)
    if (onFatal) {
      this.#fatalListeners.add(onFatal)
    }
    return () => {
      this.#listeners.delete(listener)
      if (onFatal) {
        this.#fatalListeners.delete(onFatal)
      }
    }
  }

  close() {
    this.#closed = true
    this.#listeners.clear()
    this.#fatalListeners.clear()
    try {
      this.#ws?.close()
    } catch {}
  }

  #fail(err) {
    const listeners = [...this.#fatalListeners]
    this.close()
    for (const fn of listeners) {
      fn(err)
    }
  }

  #connect({ onOpen = () => {}, onFirstFailure = null } = {}) {
    const ws = new this.#WebSocketImpl(this.#url)
    this.#ws = ws
    let opened = false
    ws.onopen = () => {
      opened = true
      this.#attempt = 0
      this.#downSince = null
      if (this.#sessionApiKey) {
        ws.send(JSON.stringify({ type: 'auth', session_api_key: this.#sessionApiKey }))
      }
      onOpen()
    }
    ws.onmessage = (message) => this.#deliver(message.data)
    ws.onerror = () => {}
    ws.onclose = (ev) => {
      if (this.#closed) {
        return
      }
      const reason = `${ev?.code ?? '?'}${ev?.reason ? ` ${ev.reason}` : ''}`
      if (!opened && onFirstFailure) {
        return onFirstFailure(new Error(`MSW event stream refused the connection (${reason})`))
      }
      if (FATAL_CLOSE_CODES.has(ev?.code)) {
        return this.#fail(new Error(`MSW event stream closed (${reason})`))
      }
      this.#downSince ??= Date.now()
      if (Date.now() - this.#downSince > FATAL_AFTER_MS) {
        return this.#fail(new Error('Lost the connection to the MSW engine'))
      }
      const delay = RECONNECT_DELAYS_MS[Math.min(this.#attempt, RECONNECT_DELAYS_MS.length - 1)]
      this.#attempt += 1
      setTimeout(() => !this.#closed && this.#connect(), delay)
    }
  }

  #remember(id) {
    this.#seen.add(id)
    if (this.#seen.size > MAX_REMEMBERED_IDS) {
      this.#seen.delete(this.#seen.values().next().value)
    }
  }

  #deliver(data) {
    let event
    try {
      event = JSON.parse(typeof data === 'string' ? data : Buffer.from(data).toString('utf8'))
    } catch {
      return
    }
    if (event?.id && !NEVER_REPLAYED_KINDS.has(event.kind)) {
      if (this.#seen.has(event.id)) {
        return
      }
      this.#remember(event.id)
    }
    for (const listener of this.#listeners) {
      listener(event)
    }
  }
}
