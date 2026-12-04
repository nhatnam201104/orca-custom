import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileKeyId } from '../../shared/cloud-sync/cloud-sync-filters-pure'
import {
  MissingTableError,
  type FileKey,
  type RemoteSyncRow,
  type SyncVersionEntry
} from '../../shared/cloud-sync/cloud-sync-types'
import type { VersionedRemote } from './cloud-sync-remote'

type LogEntry = { device: string; action: string; detail: Record<string, number> }
type VersionRow = SyncVersionEntry & FileKey

/** In-memory `sync_files` + `sync_log` + `sync_file_versions` (versions written like the server trigger). */
export class MemoryRemote implements VersionedRemote {
  readonly files = new Map<string, RemoteSyncRow>()
  readonly versions: VersionRow[] = []
  readonly logs: LogEntry[] = []
  readonly upsertBatches: number[] = []
  versionsTableMissing = false

  async listFiles(columns: readonly string[], activeOnly = false): Promise<RemoteSyncRow[]> {
    return [...this.files.values()]
      .filter((row) => !activeOnly || !row.deleted)
      .map((row) => ({
        ...Object.fromEntries(columns.map((column) => [column, row[column]])),
        scope: row.scope,
        owner: row.owner,
        path: row.path
      }))
  }

  async upsertFiles(rows: readonly Record<string, unknown>[]): Promise<void> {
    this.upsertBatches.push(rows.length)
    for (const raw of rows) {
      const text = (value: unknown): string => (typeof value === 'string' ? value : '')
      const row: RemoteSyncRow = {
        ...raw,
        scope: text(raw.scope),
        owner: text(raw.owner),
        path: text(raw.path),
        sha256: text(raw.sha256),
        deleted: raw.deleted === true,
        ciphertext: text(raw.ciphertext),
        nonce: text(raw.nonce),
        updated_at: text(raw.updated_at),
        updated_by_device: text(raw.updated_by_device)
      }
      const id = fileKeyId(row)
      this.files.set(id, row)
      const version = this.versions.filter((v) => fileKeyId(v) === id).length + 1
      this.versions.push({
        scope: row.scope,
        owner: row.owner,
        path: row.path,
        version,
        created_at: String(row.updated_at),
        deleted: Boolean(row.deleted),
        sha256: row.sha256 ?? null,
        updated_by_device: row.updated_by_device ?? null,
        ciphertext: row.ciphertext,
        nonce: row.nonce
      })
    }
  }

  async insertLog(device: string, action: string, detail: Record<string, number>): Promise<void> {
    this.logs.push({ device, action, detail })
  }

  async listVersions(
    fileKey: FileKey,
    columns: readonly string[],
    version?: number
  ): Promise<SyncVersionEntry[]> {
    if (this.versionsTableMissing) {
      throw new MissingTableError('table sync_file_versions does not exist')
    }
    return this.versions
      .filter((row) => fileKeyId(row) === fileKeyId(fileKey))
      .filter((row) => version === undefined || row.version === version)
      .sort((a, b) => b.version - a.version)
      .map(({ scope: _scope, owner: _owner, path: _path, ...entry }) =>
        columns.includes('ciphertext')
          ? entry
          : { ...entry, ciphertext: undefined, nonce: undefined }
      )
  }
}

export async function makeTempDir(prefix: string): Promise<string> {
  return mkdtemp(join(tmpdir(), `orca-cloud-sync-${prefix}-`))
}

export async function removeTempDir(path: string): Promise<void> {
  await rm(path, { recursive: true, force: true })
}

export async function writeTree(
  root: string,
  files: Record<string, string | Uint8Array>
): Promise<void> {
  for (const [rel, data] of Object.entries(files)) {
    const full = join(root, ...rel.split('/'))
    await mkdir(dirname(full), { recursive: true })
    await writeFile(full, data)
  }
}

export const PNG_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x00, 0xff, 0xfe, 0x80
])

const BOT = '.config/Orca MSW/bots/com-suon'

/** A home laid out like the Python test suite's fixture (`tests/conftest.py`). */
export function sampleHome(): Record<string, string | Uint8Array> {
  return {
    [`${BOT}/SOUL.md`]: 'soul of com-suon',
    [`${BOT}/MEMORY.md`]: 'memory index',
    [`${BOT}/memory/journal/2026-12.md`]: 'journal entry',
    [`${BOT}/skills/correct/SKILL.md`]: 'skill body',
    [`${BOT}/bot.json`]: '{"id": "x", "name": "Com Suon"}',
    [`${BOT}/AGENTS.md`]: 'agents',
    [`${BOT}/CLAUDE.md`]: '@AGENTS.md',
    '.claude/skills/notebooklm/SKILL.md': 'notebook skill',
    '.claude/skills/notebooklm/images/example.png': PNG_BYTES,
    '.claude/agents/code-reviewer.md': 'reviewer agent',
    '.claude/rules/common/agents.md': 'agent orchestration rule',
    '.claude.json': JSON.stringify({
      mcpServers: {
        search: { type: 'http', url: 'https://mcp.example.com/mcp/?apiKey=SECRET123' },
        docs: { type: 'http', url: 'https://user:pass@docs.example.com:8443/mcp#frag' },
        local: { type: 'stdio', command: 'run', args: ['--token', 'SECRET789'] }
      }
    })
  }
}
