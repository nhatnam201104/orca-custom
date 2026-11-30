/** Shared by the supervisor process and the manager (importing the supervisor would run it). */
export const GATEWAY_PIN_INTERVAL_MS = 15_000
/** Windows/macOS: Python is bundled, so the engine only needs to boot. */
export const AGENT_SERVER_READY_TIMEOUT_MS = 10 * 60_000
/** Linux: the first start may also download Python 3.12 through uv, which can take many minutes. */
export const AGENT_SERVER_READY_TIMEOUT_LINUX_MS = 20 * 60_000
/** Overrides the engine readiness wait, in seconds (e.g. on a slow network). */
export const READY_TIMEOUT_ENV = 'MSW_ENGINE_READY_TIMEOUT_SEC'
export const STOP_POLL_INTERVAL_MS = 500
export const SUPERVISOR_STATE_FILE = 'supervisor.json'
export const SUPERVISOR_OWNER = 'msw-orca'
/** Command-line signature of a supervisor process (guards against pid reuse). */
export const SUPERVISOR_COMMAND_PATTERN = /engine-supervisor\.mjs/i

/**
 * How long to wait for the engine to become ready: MSW_ENGINE_READY_TIMEOUT_SEC when it is a
 * positive number, else the platform default. The supervisor and the manager both use it.
 */
export function engineReadyTimeoutMs({ env = process.env, platform = process.platform } = {}) {
  const seconds = Number(env[READY_TIMEOUT_ENV])
  if (Number.isFinite(seconds) && seconds > 0) {
    return Math.round(seconds * 1_000)
  }
  return platform === 'linux' ? AGENT_SERVER_READY_TIMEOUT_LINUX_MS : AGENT_SERVER_READY_TIMEOUT_MS
}
