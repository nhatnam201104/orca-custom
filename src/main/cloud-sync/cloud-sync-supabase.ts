// Thin Supabase Auth + PostgREST client for the sync tables (port of `supabase_client.py`).
import {
  FILES_CONFLICT_KEY,
  FILES_TABLE,
  LOG_TABLE,
  MISSING_TABLE_CODES,
  SUPABASE_MAX_ERROR_CHARS,
  SUPABASE_PAGE_SIZE,
  SUPABASE_TIMEOUT_MS,
  VERSIONS_TABLE
} from '../../shared/cloud-sync/cloud-sync-constants'
import { isPlainObject, pythonJsonDumps } from '../../shared/cloud-sync/cloud-sync-python-json'
import {
  MissingTableError,
  SupabaseError,
  type CloudSyncAuthSession,
  type FileKey,
  type RemoteSyncRow,
  type SyncVersionEntry
} from '../../shared/cloud-sync/cloud-sync-types'
import type { VersionedRemote } from './cloud-sync-remote'

export type FetchImpl = (url: string, init: RequestInit) => Promise<Response>

export type SupabaseClientOptions = {
  readonly url: string
  readonly publishableKey: string
  readonly fetchImpl?: FetchImpl
  readonly timeoutMs?: number
}

type Params = Record<string, string>
type ParsedResponse = { status: number; statusText: string; body: unknown }

function isRemoteRow(value: unknown): value is RemoteSyncRow {
  return (
    isPlainObject(value) &&
    typeof value.scope === 'string' &&
    typeof value.owner === 'string' &&
    typeof value.path === 'string'
  )
}

function isVersionEntry(value: unknown): value is SyncVersionEntry {
  return isPlainObject(value) && typeof value.version === 'number'
}

function errorCode(body: unknown): string | null {
  return isPlainObject(body) && typeof body.code === 'string' ? body.code : null
}

export function isMissingTableResponse(status: number, body: unknown): boolean {
  const code = errorCode(body)
  return status === 404 || (code !== null && MISSING_TABLE_CODES.includes(code))
}

/** `HTTP <status>: <server message>`; only server-provided text, never request secrets. */
function errorMessage(response: ParsedResponse): string {
  let message = ''
  if (isPlainObject(response.body)) {
    for (const field of ['msg', 'message', 'error_description', 'error']) {
      const value = response.body[field]
      if (typeof value === 'string') {
        message = value
        break
      }
    }
  }
  message = message || response.statusText
  return `HTTP ${response.status}: ${message.slice(0, SUPABASE_MAX_ERROR_CHARS)}`
}

function parseSession(body: unknown): CloudSyncAuthSession {
  const user = isPlainObject(body) ? body.user : undefined
  if (
    !isPlainObject(body) ||
    !isPlainObject(user) ||
    typeof body.access_token !== 'string' ||
    typeof body.refresh_token !== 'string' ||
    typeof user.id !== 'string'
  ) {
    throw new SupabaseError('sign-in response is missing the session')
  }
  return {
    userId: user.id,
    email: typeof user.email === 'string' ? user.email : null,
    accessToken: body.access_token,
    refreshToken: body.refresh_token,
    expiresAt: typeof body.expires_at === 'number' ? body.expires_at : null
  }
}

export class CloudSyncSupabaseClient implements VersionedRemote {
  private readonly base: string
  private readonly publishableKey: string
  private readonly fetchImpl: FetchImpl
  private readonly timeoutMs: number
  private session: CloudSyncAuthSession | null = null

  constructor(options: SupabaseClientOptions) {
    this.base = options.url.replace(/\/+$/, '')
    this.publishableKey = options.publishableKey
    this.fetchImpl = options.fetchImpl ?? fetch
    this.timeoutMs = options.timeoutMs ?? SUPABASE_TIMEOUT_MS
  }

  get userId(): string | null {
    return this.session?.userId ?? null
  }

  currentSession(): CloudSyncAuthSession | null {
    return this.session
  }

  useSession(session: CloudSyncAuthSession): void {
    this.session = session
  }

  async signInWithPassword(email: string, password: string): Promise<CloudSyncAuthSession> {
    return this.authenticate('password', { email, password }, 'sign-in')
  }

  async refreshSession(refreshToken: string): Promise<CloudSyncAuthSession> {
    return this.authenticate('refresh_token', { refresh_token: refreshToken }, 'session refresh')
  }

  private async authenticate(
    grantType: string,
    payload: Record<string, string>,
    action: string
  ): Promise<CloudSyncAuthSession> {
    const response = await this.request('POST', '/auth/v1/token', {
      params: { grant_type: grantType },
      headers: { apikey: this.publishableKey },
      json: payload
    })
    if (response.status !== 200) {
      throw new SupabaseError(`${action} failed (${errorMessage(response)})`)
    }
    this.session = parseSession(response.body)
    return this.session
  }

  private authHeaders(extra: Record<string, string> = {}): Record<string, string> {
    if (this.session === null) {
      throw new SupabaseError('not signed in')
    }
    return {
      apikey: this.publishableKey,
      Authorization: `Bearer ${this.session.accessToken}`,
      ...extra
    }
  }

  private async request(
    method: string,
    path: string,
    init: { params?: Params; headers?: Record<string, string>; json?: unknown }
  ): Promise<ParsedResponse> {
    const query = init.params ? `?${new URLSearchParams(init.params).toString()}` : ''
    const headers = { ...init.headers }
    if (init.json !== undefined) {
      headers['Content-Type'] = 'application/json'
    }
    let response: Response
    try {
      response = await this.fetchImpl(`${this.base}${path}${query}`, {
        method,
        headers,
        body: init.json === undefined ? undefined : JSON.stringify(init.json),
        signal: AbortSignal.timeout(this.timeoutMs)
      })
    } catch (error) {
      const kind = error instanceof Error ? error.name : 'Error'
      throw new SupabaseError(`network request failed (${kind})`)
    }
    const text = await response.text()
    let body: unknown = null
    try {
      body = text ? JSON.parse(text) : null
    } catch {
      body = null
    }
    return { status: response.status, statusText: response.statusText, body }
  }

  private check(response: ParsedResponse, action: string): unknown {
    if (response.status >= 400) {
      throw new SupabaseError(`${action} failed (${errorMessage(response)})`)
    }
    return response.body
  }

  async listFiles(columns: readonly string[], activeOnly = false): Promise<RemoteSyncRow[]> {
    const params: Params = { select: columns.join(','), order: 'scope,owner,path' }
    if (activeOnly) {
      params.deleted = 'eq.false'
    }
    const rows: RemoteSyncRow[] = []
    for (;;) {
      const pageParams = {
        ...params,
        limit: String(SUPABASE_PAGE_SIZE),
        offset: String(rows.length)
      }
      const response = await this.request('GET', `/rest/v1/${FILES_TABLE}`, {
        params: pageParams,
        headers: this.authHeaders()
      })
      const page = this.check(response, `listing ${FILES_TABLE}`)
      if (!Array.isArray(page) || !page.every(isRemoteRow)) {
        throw new SupabaseError(`listing ${FILES_TABLE} returned malformed rows`)
      }
      rows.push(...page)
      if (page.length < SUPABASE_PAGE_SIZE) {
        return rows
      }
    }
  }

  async upsertFiles(rows: readonly Record<string, unknown>[]): Promise<void> {
    if (rows.length === 0) {
      return
    }
    const payload = rows.map((row) => ({ ...row, user_id: this.userId }))
    const response = await this.request('POST', `/rest/v1/${FILES_TABLE}`, {
      params: { on_conflict: FILES_CONFLICT_KEY },
      headers: this.authHeaders({ Prefer: 'resolution=merge-duplicates,return=minimal' }),
      json: payload
    })
    this.check(response, `upserting ${FILES_TABLE}`)
  }

  async insertLog(device: string, action: string, detail: Record<string, number>): Promise<void> {
    const response = await this.request('POST', `/rest/v1/${LOG_TABLE}`, {
      headers: this.authHeaders({ Prefer: 'return=minimal' }),
      json: { device, action, detail: pythonJsonDumps(detail) }
    })
    this.check(response, `writing ${LOG_TABLE}`)
  }

  /** HTTP status and table-missing flag for a one-row read of table. */
  async probeTable(table: string): Promise<{ status: number; missing: boolean }> {
    const response = await this.request('GET', `/rest/v1/${table}`, {
      params: { select: '*', limit: '1' },
      headers: this.authHeaders()
    })
    return {
      status: response.status,
      missing: isMissingTableResponse(response.status, response.body)
    }
  }

  async listVersions(
    fileKey: FileKey,
    columns: readonly string[],
    version?: number
  ): Promise<SyncVersionEntry[]> {
    const params: Params = {
      select: columns.join(','),
      scope: `eq.${fileKey.scope}`,
      owner: `eq.${fileKey.owner}`,
      path: `eq.${fileKey.path}`,
      order: 'version.desc'
    }
    if (version !== undefined) {
      params.version = `eq.${version}`
    }
    const response = await this.request('GET', `/rest/v1/${VERSIONS_TABLE}`, {
      params,
      headers: this.authHeaders()
    })
    if (isMissingTableResponse(response.status, response.body)) {
      throw new MissingTableError(`table ${VERSIONS_TABLE} does not exist`)
    }
    const body = this.check(response, `listing ${VERSIONS_TABLE}`)
    if (!Array.isArray(body) || !body.every(isVersionEntry)) {
      throw new SupabaseError(`listing ${VERSIONS_TABLE} returned malformed rows`)
    }
    return body
  }
}
