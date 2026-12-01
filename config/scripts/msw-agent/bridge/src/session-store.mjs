/**
 * ACP session ids → MSW conversation, kept on disk so a new bridge process can reopen a chat
 * (`session/load`) and MSW keeps the earlier messages. Shared by every bridge process.
 */
import { join } from 'node:path'
import { bridgeStateDir } from './msw-install.mjs'
import { readJson, writeJsonAtomic } from './state-files.mjs'

const SESSIONS_FILE = 'acp-sessions.json'
const MAX_RECORDS = 500

const isRecord = (r) =>
  r !== null &&
  typeof r === 'object' &&
  typeof r.cwd === 'string' &&
  typeof r.conversationId === 'string' &&
  r.conversationId.length > 0

/** @param {{ file?: () => string, now?: () => number }} [o] */
export function createFileSessionStore({
  file = () => join(bridgeStateDir(), SESSIONS_FILE),
  now = Date.now
} = {}) {
  const read = () => {
    const data = readJson(file())
    return data && typeof data === 'object' && !Array.isArray(data) ? data : {}
  }
  return {
    get(id) {
      const record = read()[id]
      return isRecord(record) ? record : null
    },
    put(id, record) {
      const all = { ...read(), [id]: { ...record, updatedAt: now() } }
      const newest = Object.entries(all)
        .sort(([, a], [, b]) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
        .slice(0, MAX_RECORDS)
      writeJsonAtomic(file(), Object.fromEntries(newest))
    },
    remove(id) {
      const { [id]: _dropped, ...rest } = read()
      writeJsonAtomic(file(), rest)
    }
  }
}

/** A store that keeps nothing across processes; for tests. */
export function createMemorySessionStore() {
  const records = new Map()
  return {
    get: (id) => records.get(id) ?? null,
    put: (id, record) => void records.set(id, record),
    remove: (id) => void records.delete(id)
  }
}
