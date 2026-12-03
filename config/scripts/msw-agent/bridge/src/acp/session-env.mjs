/**
 * Per-session terminal environment forwarding for Orca chats running over the
 * shared MSW engine. The shared engine runs with all ORCA_* vars stripped; each
 * Orca conversation receives only its own safe session ORCA_* vars and CLI PATH.
 */
import { posix, win32 } from 'node:path'
import { resolveMswInstall } from '../msw-install.mjs'

const ENV_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/
const EXCLUDED_ORCA_TERMINAL_ENV = new Set([
  'ORCA_AGENT_SESSION_SPAWN_TOKEN',
  'ORCA_PROVIDER_TREE',
  'ORCA_PANE_KEY',
  'ORCA_TAB_ID',
  'ORCA_AGENT_LAUNCH_TOKEN'
])

export function defaultEnginePathDirs() {
  try {
    const install = resolveMswInstall()
    return [install.binDir, install.nodeBinDir ?? install.nodeDir].filter(Boolean)
  } catch {
    return []
  }
}

/**
 * Extract Orca session environment variables to attach to this conversation's terminal tool.
 * Returns null when the bridge was not launched with any Orca session env vars.
 */
export function buildSessionTerminalEnv(
  env = process.env,
  { platform = process.platform, extraPathDirs = [] } = {}
) {
  if (!env || typeof env !== 'object') {
    return null
  }
  const forwarded = {}
  for (const [key, value] of Object.entries(env)) {
    if (
      !key.startsWith('ORCA_') ||
      EXCLUDED_ORCA_TERMINAL_ENV.has(key) ||
      !ENV_NAME_RE.test(key) ||
      value === undefined ||
      value === null
    ) {
      continue
    }
    const str = String(value)
    if (str.includes('\0')) {
      continue
    }
    forwarded[key] = str
  }
  if (Object.keys(forwarded).length === 0) {
    return null
  }
  const pathMod = platform === 'win32' ? win32 : posix
  const cliCommand = forwarded.ORCA_CLI_COMMAND?.trim()
  const orcaCliDir =
    forwarded.ORCA_CLI_BIN_DIR?.trim() ||
    (cliCommand && pathMod.isAbsolute(cliCommand) ? pathMod.dirname(cliCommand) : '')
  const pathKey = Object.keys(env).find((k) => k.toUpperCase() === 'PATH')
  const rawPath = pathKey ? String(env[pathKey] ?? '') : ''
  if (orcaCliDir && rawPath && !rawPath.includes('\0')) {
    const delimiter = platform === 'win32' ? ';' : ':'
    const norm = (dir) => (platform === 'win32' ? dir.toLowerCase() : dir)
    const seen = new Set()
    const merged = []
    for (const dir of [orcaCliDir, ...extraPathDirs, ...rawPath.split(delimiter)]) {
      if (!dir) {
        continue
      }
      const key = norm(dir)
      if (!seen.has(key)) {
        seen.add(key)
        merged.push(dir)
      }
    }
    if (merged.length > 0) {
      forwarded.PATH = merged.join(delimiter)
    }
  }
  return forwarded
}
