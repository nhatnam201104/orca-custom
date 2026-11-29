/**
 * Talk to a running MSW engine: read its session key and probe its health.
 */
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { mswStateDir } from './msw-install.mjs'

export const HUB_PORT = 28080
export const ENGINE_PORTS = Object.freeze([28000, 28001])
export const HUB_URL = `http://127.0.0.1:${HUB_PORT}`
const PROBE_TIMEOUT_MS = 2_000

// An authenticated agent-server API route reached through the hub. /server_info
// is NOT a readiness signal: during boot MSW's hub answers it with a bootstrap
// stub (HTTP 200) seconds before the real agent-server is up, while /api/*
// requests hang until it is.
export const READINESS_PATH = '/api/conversations/count'

export const EngineState = Object.freeze({
  HEALTHY: 'healthy',
  STARTING: 'starting',
  DOWN: 'down',
  AUTH_FAILED: 'auth-failed',
  UNHEALTHY: 'unhealthy'
})

/** Session API key the engine persists for local clients, or null. */
export function readSessionApiKey({ env = process.env, home = homedir() } = {}) {
  if (env.LOCAL_BACKEND_API_KEY && env.LOCAL_BACKEND_API_KEY.trim()) {
    return env.LOCAL_BACKEND_API_KEY.trim()
  }
  try {
    const key = readFileSync(join(mswStateDir(home), 'agent-canvas', 'api-key.txt'), 'utf8').trim()
    return key || null
  } catch {
    return null
  }
}

export function authHeaders(sessionApiKey) {
  return sessionApiKey ? { 'X-Session-API-Key': sessionApiKey } : {}
}

/**
 * Map the HTTP status of an authenticated READINESS_PATH request to an engine state.
 * 200 = serving. 401/403 = agent-server is up but rejects our session key.
 * 502/503/504 = hub is up but the agent-server behind it is not bound yet.
 */
export function classifyReadinessStatus(status) {
  if (status === 200) {
    return EngineState.HEALTHY
  }
  if (status === 401 || status === 403) {
    return EngineState.AUTH_FAILED
  }
  // 500 included: the hub answers it while a client it proxies to restarts.
  if (status === 500 || status === 502 || status === 503 || status === 504) {
    return EngineState.STARTING
  }
  return EngineState.UNHEALTHY
}

const TRANSIENT_SOCKET_CODES = new Set([
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_SOCKET',
  'ECONNRESET',
  'EPIPE'
])

/** Map a failed request (no HTTP response) to an engine state. */
export function classifyRequestError(err) {
  const code = err?.cause?.code
  if (code === 'ECONNREFUSED') {
    return EngineState.DOWN
  }
  // The hub holds /api/* requests while the agent-server boots.
  if (err?.name === 'TimeoutError' || TRANSIENT_SOCKET_CODES.has(code)) {
    return EngineState.STARTING
  }
  return EngineState.UNHEALTHY
}

/** Probe the hub once. Never throws. */
export async function probeEngine({
  hubUrl = HUB_URL,
  sessionApiKey = readSessionApiKey(),
  fetchImpl = fetch
} = {}) {
  try {
    const res = await fetchImpl(`${hubUrl}${READINESS_PATH}`, {
      headers: authHeaders(sessionApiKey),
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS)
    })
    await res.body?.cancel().catch(() => {})
    return { state: classifyReadinessStatus(res.status), status: res.status }
  } catch (err) {
    return { state: classifyRequestError(err), status: null, error: err?.cause?.code ?? err?.name }
  }
}
