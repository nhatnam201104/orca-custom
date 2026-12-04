// Allowlist/denylist decisions ported 1:1 from Python `orca_sync.filters` (no filesystem access).
import {
  BOT_JSON,
  BOT_JSON_ALLOWED_KEYS,
  BOT_JSON_SENSITIVE_KEY_PATTERNS,
  BOT_ROOT_FILES,
  BOT_SCOPE,
  BOT_SUBTREES,
  BOTS_DIR,
  CLAUDE_OWNER,
  EXCLUDED_DIRS,
  FORBIDDEN_NAMES,
  FORBIDDEN_SUBSTRINGS,
  FORBIDDEN_SUFFIXES,
  GLOBAL_DIRS,
  MCP_DIR,
  MCP_PATH,
  MCP_SCOPE,
  REMOTE_SIDECAR_MARKER,
  SYNC_SCOPES
} from './cloud-sync-constants'
import { compareCodePoints, isPlainObject, pythonRepr } from './cloud-sync-python-json'
import {
  PathRejectedError,
  type Comparison,
  type FileKey,
  type PathParts,
  type SyncScope
} from './cloud-sync-types'

export {
  renderMcpManifest,
  sanitizeServers,
  sanitizeUrl,
  type McpManifestEntry
} from './cloud-sync-mcp-manifest'

export function rejectionReason(segments: readonly string[]): string | null {
  if (segments.length === 0) {
    return 'empty path'
  }
  for (const segment of segments) {
    if (segment === '' || segment === '.' || segment === '..') {
      return 'unsafe path segment'
    }
    if (EXCLUDED_DIRS.has(segment)) {
      return `excluded directory ${pythonRepr(segment)}`
    }
    if (FORBIDDEN_NAMES.has(segment)) {
      return `forbidden name ${pythonRepr(segment)}`
    }
    const lowered = segment.toLowerCase()
    if (FORBIDDEN_SUBSTRINGS.some((pattern) => lowered.includes(pattern))) {
      return `forbidden pattern in ${pythonRepr(segment)}`
    }
  }
  const last = segments.at(-1)!
  const name = last.toLowerCase()
  if (
    name === '.env' ||
    name.startsWith('.env.') ||
    FORBIDDEN_SUFFIXES.some((suffix) => name.endsWith(suffix))
  ) {
    return `forbidden file type ${pythonRepr(last)}`
  }
  if (name.includes(REMOTE_SIDECAR_MARKER)) {
    return `conflict sidecar ${pythonRepr(last)}`
  }
  return null
}

export function validateRelpath(path: string): string[] {
  if (!path || path.startsWith('/') || path.includes('\\') || path.includes('\0')) {
    throw new PathRejectedError(`${pythonRepr(path)}: absolute or malformed path`)
  }
  const segments = path.split('/')
  const reason = rejectionReason(segments)
  if (reason) {
    throw new PathRejectedError(`${pythonRepr(path)}: ${reason}`)
  }
  return segments
}

export function validateBotOwner(owner: string): void {
  if (!owner || owner.startsWith('.') || /[/\\\0]/.test(owner)) {
    throw new PathRejectedError(`invalid bot name ${pythonRepr(owner)}`)
  }
  const reason = rejectionReason([owner])
  if (reason) {
    throw new PathRejectedError(`bot ${pythonRepr(owner)}: ${reason}`)
  }
}

export function isSyncScope(scope: string): scope is SyncScope {
  return SYNC_SCOPES.some((known) => known === scope)
}

/** Validate a remote/local identity and return its path segments; throws PathRejectedError. */
export function validateItem(scope: string, owner: string, path: string): string[] {
  if (!isSyncScope(scope)) {
    throw new PathRejectedError(`unknown scope ${pythonRepr(scope)}`)
  }
  const segments = validateRelpath(path)
  if (segments.at(-1) === BOT_JSON && !(scope === BOT_SCOPE && path === BOT_JSON)) {
    throw new PathRejectedError(`${pythonRepr(path)}: ${BOT_JSON} is only allowed at a bot root`)
  }
  if (scope === BOT_SCOPE) {
    validateBotOwner(owner)
    const inSubtree = segments.length > 1 && BOT_SUBTREES.has(segments[0])
    if (!BOT_ROOT_FILES.has(path) && !inSubtree) {
      throw new PathRejectedError(`${pythonRepr(path)}: not in the bot allowlist`)
    }
    return segments
  }
  if (owner !== CLAUDE_OWNER) {
    throw new PathRejectedError(
      `scope ${pythonRepr(scope)} requires owner ${pythonRepr(CLAUDE_OWNER)}`
    )
  }
  if (scope === MCP_SCOPE && path !== MCP_PATH) {
    throw new PathRejectedError(
      `scope ${pythonRepr(MCP_SCOPE)} only allows ${pythonRepr(MCP_PATH)}`
    )
  }
  return segments
}

/** Every object key in a JSON document, in Python's stack order (dicts nested in lists too). */
function* iterKeys(value: unknown): Generator<string> {
  const stack: unknown[] = [value]
  while (stack.length > 0) {
    const current = stack.pop()
    if (isPlainObject(current)) {
      yield* Object.keys(current)
      stack.push(...Object.values(current))
    } else if (Array.isArray(current)) {
      stack.push(...current)
    }
  }
}

function isSensitiveKey(key: string): boolean {
  const lowered = key.toLowerCase()
  return BOT_JSON_SENSITIVE_KEY_PATTERNS.some((pattern) => lowered.includes(pattern))
}

const INVALID_BOT_JSON = 'not a valid JSON object'

function parseJsonDocument(data: Uint8Array | string): unknown {
  // ignoreBOM keeps a leading BOM so JSON.parse rejects it, like Python's json.loads(str).
  const text =
    typeof data === 'string'
      ? data
      : new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(data)
  return JSON.parse(text)
}

/** Null when bot.json is safe to sync, else a reason that never includes values. */
export function validateBotJson(data: Uint8Array | string): string | null {
  let document: unknown
  try {
    document = parseJsonDocument(data)
  } catch {
    return INVALID_BOT_JSON
  }
  if (!isPlainObject(document)) {
    return INVALID_BOT_JSON
  }
  for (const field of ['id', 'name']) {
    const value = document[field]
    if (typeof value !== 'string' || !value) {
      return "missing required string field 'id' or 'name'"
    }
  }
  for (const key of iterKeys(document)) {
    if (isSensitiveKey(key)) {
      return `sensitive key ${pythonRepr(key)} not allowed`
    }
  }
  const disallowed = Object.keys(document)
    .filter((key) => !BOT_JSON_ALLOWED_KEYS.has(key))
    .sort(compareCodePoints)
  if (disallowed.length > 0) {
    return `disallowed key ${disallowed.map(pythonRepr).join(', ')} not in allowlist`
  }
  return null
}

export function fileKeyId(key: FileKey): string {
  return JSON.stringify([key.scope, key.owner, key.path])
}

export function parseFileKey(id: string): FileKey {
  const parsed: unknown = JSON.parse(id)
  if (
    !Array.isArray(parsed) ||
    parsed.length !== 3 ||
    !parsed.every((part) => typeof part === 'string')
  ) {
    throw new PathRejectedError('malformed file key id')
  }
  return { scope: parsed[0], owner: parsed[1], path: parsed[2] }
}

export function compareFileKeys(a: FileKey, b: FileKey): number {
  return (
    compareCodePoints(a.scope, b.scope) ||
    compareCodePoints(a.owner, b.owner) ||
    compareCodePoints(a.path, b.path)
  )
}

function sortedKeys(ids: Iterable<string>): FileKey[] {
  return [...ids].map(parseFileKey).sort(compareFileKeys)
}

/** Classify file keys (by `fileKeyId`) by presence and sha256 on each side. */
export function compareHashes(
  local: ReadonlyMap<string, string>,
  remote: ReadonlyMap<string, string>
): Comparison {
  const shared = [...local.keys()].filter((id) => remote.has(id))
  return {
    localOnly: sortedKeys([...local.keys()].filter((id) => !remote.has(id))),
    remoteOnly: sortedKeys([...remote.keys()].filter((id) => !local.has(id))),
    identical: sortedKeys(shared.filter((id) => local.get(id) === remote.get(id))),
    differing: sortedKeys(shared.filter((id) => local.get(id) !== remote.get(id)))
  }
}

export type DestinationLayout = {
  /** Bots root relative to the restore root; defaults to `.config/Orca MSW/bots`. */
  readonly botsDir?: PathParts
  /** MCP manifest directory relative to the restore root; defaults to `.config/orca-sync`. */
  readonly mcpDir?: PathParts
}

/** Where a validated item lives relative to the restore root. */
export function relativeDestination(
  scope: string,
  owner: string,
  segments: PathParts,
  options: DestinationLayout = {}
): string[] {
  if (scope === BOT_SCOPE) {
    return [...(options.botsDir ?? BOTS_DIR), owner, ...segments]
  }
  if (scope === MCP_SCOPE) {
    return [...(options.mcpDir ?? MCP_DIR), ...segments]
  }
  const base = GLOBAL_DIRS[scope]
  if (!base) {
    throw new PathRejectedError(`unknown scope ${pythonRepr(scope)}`)
  }
  return [...base, ...segments]
}
