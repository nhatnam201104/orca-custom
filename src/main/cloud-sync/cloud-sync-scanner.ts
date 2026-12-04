// Async port of Python `orca_sync.filters.scan`: collect every allowlisted local file.
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import {
  BOT_JSON,
  BOT_ROOT_FILES,
  BOT_SCOPE,
  BOT_SUBTREES,
  BOTS_DIR,
  CLAUDE_JSON,
  CLAUDE_OWNER,
  GLOBAL_DIRS,
  MCP_DIR,
  MCP_PATH,
  MCP_SCOPE
} from '../../shared/cloud-sync/cloud-sync-constants'
import {
  compareFileKeys,
  rejectionReason,
  renderMcpManifest,
  sanitizeServers,
  validateBotJson,
  validateBotOwner,
  validateItem
} from '../../shared/cloud-sync/cloud-sync-filters-pure'
import {
  serversFromClaudeJson,
  serversFromManifest
} from '../../shared/cloud-sync/cloud-sync-mcp-manifest'
import { compareCodePoints } from '../../shared/cloud-sync/cloud-sync-python-json'
import { ScanError, type SyncItem } from '../../shared/cloud-sync/cloud-sync-types'
import { sha256Hex } from './cloud-sync-crypto'
import { isRealDir, readRegularFile } from './cloud-sync-fsutil'

export type ScanRoots = {
  /** Home holding `.claude/` and `.claude.json`. */
  readonly homeDir: string
  /** Orca bots root (in Orca: `botsRootFolder()`). */
  readonly botsRoot: string
  /** Cloud Sync config dir; holds the restored `mcp-servers.json` fallback manifest. */
  readonly configDir: string
}

export type ScanWarn = (message: string) => void

/** The Python client's layout: bots under `.config/Orca MSW/bots`, config in `.config/orca-sync`. */
export function defaultScanRoots(homeDir: string): ScanRoots {
  return { homeDir, botsRoot: join(homeDir, ...BOTS_DIR), configDir: join(homeDir, ...MCP_DIR) }
}

export function makeSyncItem(
  scope: string,
  owner: string,
  path: string,
  data: Uint8Array,
  mtimeSec: number
): SyncItem {
  return { scope, owner, path, data, mtimeSec, sha256: sha256Hex(data) }
}

async function loadItem(
  scope: string,
  owner: string,
  path: string,
  full: string
): Promise<SyncItem | null> {
  try {
    validateItem(scope, owner, path)
  } catch {
    return null
  }
  const loaded = await readRegularFile(full)
  return loaded && makeSyncItem(scope, owner, path, loaded.data, loaded.mtimeSec)
}

/** Walk root without following symlinks, pruning rejected directory names; yields [rel, full]. */
async function walk(root: string, rel = ''): Promise<[string, string][]> {
  let entries
  try {
    entries = await readdir(root, { withFileTypes: true })
  } catch {
    return []
  }
  const files: [string, string][] = []
  const dirs: string[] = []
  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (rejectionReason([entry.name]) === null) {
        dirs.push(entry.name)
      }
    } else {
      files.push([rel + entry.name, join(root, entry.name)])
    }
  }
  files.sort((a, b) => compareCodePoints(a[0], b[0]))
  for (const name of dirs.sort(compareCodePoints)) {
    files.push(...(await walk(join(root, name), `${rel}${name}/`)))
  }
  return files
}

async function scanTree(
  scope: string,
  owner: string,
  root: string,
  prefix: string
): Promise<SyncItem[]> {
  if (!(await isRealDir(root))) {
    return []
  }
  const items: SyncItem[] = []
  for (const [rel, full] of await walk(root)) {
    const item = await loadItem(scope, owner, prefix + rel, full)
    if (item) {
      items.push(item)
    }
  }
  return items
}

async function scanBot(owner: string, botDir: string, warn: ScanWarn): Promise<SyncItem[]> {
  const items: SyncItem[] = []
  for (const name of [...BOT_ROOT_FILES].sort(compareCodePoints)) {
    const item = await loadItem(BOT_SCOPE, owner, name, join(botDir, name))
    if (!item) {
      continue
    }
    if (name === BOT_JSON) {
      const reason = validateBotJson(item.data)
      if (reason !== null) {
        warn(`skipping bot/${owner}/${BOT_JSON}: ${reason}`)
        continue
      }
    }
    items.push(item)
  }
  for (const subtree of [...BOT_SUBTREES].sort(compareCodePoints)) {
    items.push(...(await scanTree(BOT_SCOPE, owner, join(botDir, subtree), `${subtree}/`)))
  }
  return items
}

async function scanBots(botsRoot: string, warn: ScanWarn): Promise<SyncItem[]> {
  if (!(await isRealDir(botsRoot))) {
    return []
  }
  const items: SyncItem[] = []
  for (const owner of (await readdir(botsRoot)).sort(compareCodePoints)) {
    try {
      validateBotOwner(owner)
    } catch {
      continue
    }
    const botDir = join(botsRoot, owner)
    if (await isRealDir(botDir)) {
      items.push(...(await scanBot(owner, botDir, warn)))
    }
  }
  return items
}

/** Sanitized MCP manifest from `~/.claude.json`, falling back to a previously restored manifest. */
export async function buildMcpManifest(roots: ScanRoots): Promise<SyncItem | null> {
  const sources = [
    [join(roots.homeDir, CLAUDE_JSON), serversFromClaudeJson],
    [join(roots.configDir, MCP_PATH), serversFromManifest]
  ] as const
  for (const [source, extract] of sources) {
    const loaded = await readRegularFile(source)
    if (loaded === null) {
      continue
    }
    let document: unknown
    try {
      document = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(loaded.data))
    } catch {
      throw new ScanError(`${source} is not valid JSON`)
    }
    const entries = sanitizeServers(extract(document))
    if (entries.length === 0) {
      return null
    }
    return makeSyncItem(
      MCP_SCOPE,
      CLAUDE_OWNER,
      MCP_PATH,
      renderMcpManifest(entries),
      loaded.mtimeSec
    )
  }
  return null
}

function ignoreWarning(): void {}

/** Every eligible local file; unsafe bot.json files are skipped via warn. Sorted by key. */
export async function scanLocalFiles(
  roots: ScanRoots,
  warn: ScanWarn = ignoreWarning
): Promise<SyncItem[]> {
  const items = await scanBots(roots.botsRoot, warn)
  for (const [scope, parts] of Object.entries(GLOBAL_DIRS)) {
    items.push(...(await scanTree(scope, CLAUDE_OWNER, join(roots.homeDir, ...parts), '')))
  }
  const manifest = await buildMcpManifest(roots)
  if (manifest) {
    items.push(manifest)
  }
  return items.sort(compareFileKeys)
}
