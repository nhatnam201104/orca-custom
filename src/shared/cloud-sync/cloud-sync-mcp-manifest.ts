// Port of Python `urlsplit`-based MCP URL sanitizing so both clients emit identical manifests.
import { MCP_URL_SCHEMES } from './cloud-sync-constants'
import { compareCodePoints, isPlainObject, pythonJsonDumps } from './cloud-sync-python-json'

export type McpManifestEntry = { readonly name: string; readonly url: string }

const SCHEME_CHARS = /^[A-Za-z0-9+\-.]+$/
/* oxlint-disable no-control-regex -- Python strips the WHATWG C0-or-space prefix and checks ASCII */
const LEADING_C0_OR_SPACE = /^[\u0000- ]+/
const NON_ASCII = /[^\u0000-\u007f]/
/* oxlint-enable no-control-regex */
const UNSAFE_URL_CHARS = /[\t\r\n]/g

type SplitUrl = { scheme: string; netloc: string; path: string }

function isIpv4(text: string): boolean {
  const parts = text.split('.')
  return (
    parts.length === 4 &&
    parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255 && !/^0\d/.test(part))
  )
}

function isIpv6(text: string): boolean {
  const [address, ...scope] = text.split('%')
  if (scope.length > 1 || (scope.length === 1 && (scope[0] === '' || scope[0].includes('/')))) {
    return false
  }
  let groups = address.split(':')
  if (groups.length > 0 && isIpv4(groups.at(-1)!)) {
    groups = [...groups.slice(0, -1), '0', '0']
  }
  const doubles = address.split('::').length - 1
  if (doubles > 1 || groups.length < 3 || groups.length > 9) {
    return false
  }
  const trimmed = groups.filter((group, index) => {
    const edge = index === 0 || index === groups.length - 1
    return !(group === '' && (edge || doubles === 1))
  })
  if (trimmed.some((group) => !/^[0-9a-fA-F]{1,4}$/.test(group))) {
    return false
  }
  return doubles === 1 ? trimmed.length < 8 : trimmed.length === 8
}

function checkBracketedHost(hostname: string): void {
  if (hostname.startsWith('v')) {
    if (!/^v[a-fA-F0-9]+\..+$/s.test(hostname)) {
      throw new Error('IPvFuture address is invalid')
    }
  } else if (!isIpv6(hostname)) {
    throw new Error('Invalid IPv6 URL')
  }
}

function checkBracketedNetloc(netloc: string): void {
  const hostAndPort = netloc.slice(netloc.lastIndexOf('@') + 1)
  const open = hostAndPort.indexOf('[')
  let hostname: string
  if (open !== -1) {
    if (open > 0) {
      throw new Error('Invalid IPv6 URL')
    }
    const bracketed = hostAndPort.slice(open + 1)
    const close = bracketed.indexOf(']')
    hostname = close !== -1 ? bracketed.slice(0, close) : bracketed
    const rest = close !== -1 ? bracketed.slice(close + 1) : ''
    if (rest && !rest.startsWith(':')) {
      throw new Error('Invalid IPv6 URL')
    }
  } else {
    hostname = hostAndPort.split(':')[0]
  }
  checkBracketedHost(hostname)
}

function splitUrl(raw: string): SplitUrl {
  let url = raw.replace(LEADING_C0_OR_SPACE, '').replace(UNSAFE_URL_CHARS, '')
  let scheme = ''
  const colon = url.indexOf(':')
  if (colon > 0 && /^[A-Za-z]/.test(url) && SCHEME_CHARS.test(url.slice(0, colon))) {
    scheme = url.slice(0, colon).toLowerCase()
    url = url.slice(colon + 1)
  }
  let netloc = ''
  if (url.startsWith('//')) {
    const delimiters = ['/', '?', '#'].map((c) => url.indexOf(c, 2)).filter((i) => i >= 0)
    const end = delimiters.length > 0 ? Math.min(...delimiters) : url.length
    netloc = url.slice(2, end)
    url = url.slice(end)
    if (netloc.includes('[') !== netloc.includes(']')) {
      throw new Error('Invalid IPv6 URL')
    }
    if (netloc.includes('[')) {
      checkBracketedNetloc(netloc)
    }
  }
  const path = url.split('#')[0].split('?')[0]
  if (netloc && NON_ASCII.test(netloc)) {
    const stripped = netloc.replace(/[@:#?]/g, '')
    const normalized = stripped.normalize('NFKC')
    if (normalized !== stripped && /[/?#@:]/.test(normalized)) {
      throw new Error('netloc contains invalid characters under NFKC normalization')
    }
  }
  return { scheme, netloc, path }
}

function hostInfo(netloc: string): { hostname: string | null; port: string | null } {
  const info = netloc.slice(netloc.lastIndexOf('@') + 1)
  const open = info.indexOf('[')
  let hostname: string
  let port: string
  if (open !== -1) {
    const bracketed = info.slice(open + 1)
    const close = bracketed.indexOf(']')
    hostname = close !== -1 ? bracketed.slice(0, close) : bracketed
    const after = close !== -1 ? bracketed.slice(close + 1) : ''
    const portColon = after.indexOf(':')
    port = portColon !== -1 ? after.slice(portColon + 1) : ''
  } else {
    const colon = info.indexOf(':')
    hostname = colon !== -1 ? info.slice(0, colon) : info
    port = colon !== -1 ? info.slice(colon + 1) : ''
  }
  if (!hostname) {
    return { hostname: null, port: port || null }
  }
  const zone = hostname.indexOf('%')
  const lowered =
    zone !== -1
      ? hostname.slice(0, zone).toLowerCase() + hostname.slice(zone)
      : hostname.toLowerCase()
  return { hostname: lowered, port: port || null }
}

function parsePort(port: string | null): number | null {
  if (port === null) {
    return null
  }
  if (!/^[0-9]+$/.test(port)) {
    throw new Error('Port could not be cast to integer value')
  }
  const value = Number.parseInt(port, 10)
  if (value > 65535) {
    throw new Error('Port out of range 0-65535')
  }
  return value
}

/** Reduce a URL to scheme://host[:port]/path, dropping credentials, query and fragment. */
export function sanitizeUrl(url: unknown): string | null {
  if (typeof url !== 'string') {
    return null
  }
  let split: SplitUrl
  let port: number | null
  let hostname: string | null
  try {
    split = splitUrl(url.trim())
    const info = hostInfo(split.netloc)
    hostname = info.hostname
    port = parsePort(info.port)
  } catch {
    return null
  }
  if (!MCP_URL_SCHEMES.includes(split.scheme) || !hostname) {
    return null
  }
  const host = hostname.includes(':') ? `[${hostname}]` : hostname
  const netloc = port === null ? host : `${host}:${port}`
  const path = split.path && !split.path.startsWith('/') ? `/${split.path}` : split.path
  return `${split.scheme}://${netloc}${path}`
}

/** Keep remote (non-stdio) servers by name with sanitized URLs, sorted by name. */
export function sanitizeServers(
  servers: Iterable<readonly [unknown, unknown]>
): McpManifestEntry[] {
  const entries = new Map<string, McpManifestEntry>()
  for (const [name, config] of servers) {
    if (typeof name !== 'string' || !name || !isPlainObject(config)) {
      continue
    }
    if (config.type === 'stdio') {
      continue
    }
    const url = sanitizeUrl(config.url)
    if (url) {
      entries.set(name, { name, url })
    }
  }
  return [...entries.keys()].sort(compareCodePoints).map((name) => entries.get(name)!)
}

/** Python `json.dumps(entries, indent=2, sort_keys=True) + "\n"` as UTF-8 bytes. */
export function renderMcpManifest(entries: readonly McpManifestEntry[]): Uint8Array {
  return new TextEncoder().encode(`${pythonJsonDumps(entries, { indent: 2 })}\n`)
}

export function serversFromClaudeJson(document: unknown): [unknown, unknown][] {
  const servers = isPlainObject(document) ? document.mcpServers : undefined
  return isPlainObject(servers) ? Object.entries(servers) : []
}

export function serversFromManifest(document: unknown): [unknown, unknown][] {
  if (!Array.isArray(document)) {
    return []
  }
  return document.filter(isPlainObject).map((entry) => [entry.name, entry])
}
