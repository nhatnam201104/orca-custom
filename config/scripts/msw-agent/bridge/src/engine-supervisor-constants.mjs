/** Shared by the supervisor process and the manager (importing the supervisor would run it). */
export const GATEWAY_PIN_INTERVAL_MS = 15_000
export const AGENT_SERVER_READY_TIMEOUT_MS = 10 * 60_000
export const STOP_POLL_INTERVAL_MS = 500
export const SUPERVISOR_STATE_FILE = 'supervisor.json'
export const SUPERVISOR_OWNER = 'msw-orca'
/** Command-line signature of a supervisor process (guards against Windows pid reuse). */
export const SUPERVISOR_COMMAND_PATTERN = /engine-supervisor\.mjs/i
