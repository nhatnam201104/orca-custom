import { describe, expect, it } from 'vitest'
import { MissingTableError, SupabaseError } from '../../shared/cloud-sync/cloud-sync-types'
import { errorMessage } from './cloud-sync-fsutil'
import { CloudSyncSupabaseClient, type FetchImpl } from './cloud-sync-supabase'

const PASSWORD = 'pw-SECRET-123'
const KEY = 'sb_publishable_SECRET'
type Call = { url: URL; init: RequestInit }

function fakeFetch(respond: (call: Call) => Response): { fetchImpl: FetchImpl; calls: Call[] } {
  const calls: Call[] = []
  const fetchImpl: FetchImpl = async (url, init) => {
    const call = { url: new URL(url), init }
    calls.push(call)
    return respond(call)
  }
  return { fetchImpl, calls }
}

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

const SESSION = {
  access_token: 'access-SECRET',
  refresh_token: 'refresh-SECRET',
  expires_at: 1_900_000_000,
  user: { id: 'user-1', email: 'a@example.com' }
}

async function signedIn(respond: (call: Call) => Response) {
  const fake = fakeFetch((call) =>
    call.url.pathname === '/auth/v1/token' ? json(200, SESSION) : respond(call)
  )
  const client = new CloudSyncSupabaseClient({
    url: 'https://x.supabase.co/',
    publishableKey: KEY,
    ...fake
  })
  await client.signInWithPassword('a@example.com', PASSWORD)
  return { client, calls: fake.calls }
}

describe('CloudSyncSupabaseClient', () => {
  it('signs in and refreshes via the token endpoint', async () => {
    const { client, calls } = await signedIn(() => json(500, {}))
    expect(client.userId).toBe('user-1')
    expect(calls[0].url.searchParams.get('grant_type')).toBe('password')
    expect(calls[0].init.headers).toMatchObject({ apikey: KEY })
    const refreshed = await client.refreshSession('refresh-SECRET')
    expect(refreshed).toMatchObject({
      userId: 'user-1',
      refreshToken: 'refresh-SECRET',
      expiresAt: 1_900_000_000
    })
    expect(calls[1].url.searchParams.get('grant_type')).toBe('refresh_token')
  })

  it('never echoes the password or keys in sign-in errors', async () => {
    const { fetchImpl } = fakeFetch(() =>
      json(400, { error_description: 'Invalid login credentials' })
    )
    const client = new CloudSyncSupabaseClient({
      url: 'https://x.supabase.co',
      publishableKey: KEY,
      fetchImpl
    })
    const failure = await client
      .signInWithPassword('a@example.com', PASSWORD)
      .catch((e: unknown) => e)
    expect(failure).toBeInstanceOf(SupabaseError)
    expect(errorMessage(failure)).toBe('sign-in failed (HTTP 400: Invalid login credentials)')
    const network = new CloudSyncSupabaseClient({
      url: 'https://x.supabase.co',
      publishableKey: KEY,
      fetchImpl: async () => {
        throw new TypeError(`fetch failed ${PASSWORD}`)
      }
    })
    const netFailure = await network.signInWithPassword('a', PASSWORD).catch((e: unknown) => e)
    expect(errorMessage(netFailure)).toBe('network request failed (TypeError)')
  })

  it('paginates sync_files by 1000 and upserts with the conflict key', async () => {
    const page = (n: number) =>
      Array.from({ length: n }, (_, i) => ({ scope: 'bot', owner: 'o', path: `${i}` }))
    const { client, calls } = await signedIn((call) => {
      if (call.init.method === 'POST') {
        return new Response(null, { status: 201 })
      }
      return json(200, call.url.searchParams.get('offset') === '0' ? page(1000) : page(3))
    })
    const rows = await client.listFiles(['scope', 'owner', 'path'], true)
    expect(rows).toHaveLength(1003)
    expect(calls[2].url.searchParams.get('offset')).toBe('1000')
    expect(calls[1].url.searchParams.get('deleted')).toBe('eq.false')
    expect(calls[1].init.headers).toMatchObject({ Authorization: 'Bearer access-SECRET' })

    await client.upsertFiles([{ scope: 'bot', owner: 'o', path: 'SOUL.md' }])
    const upsert = calls.at(-1)!
    expect(upsert.url.searchParams.get('on_conflict')).toBe('user_id,scope,owner,path')
    expect(upsert.init.headers).toMatchObject({
      Prefer: 'resolution=merge-duplicates,return=minimal'
    })
    expect(JSON.parse(String(upsert.init.body))).toEqual([
      { scope: 'bot', owner: 'o', path: 'SOUL.md', user_id: 'user-1' }
    ])

    await client.insertLog('dev', 'push', { uploaded: 1, deleted: 0 })
    expect(JSON.parse(String(calls.at(-1)!.init.body))).toEqual({
      device: 'dev',
      action: 'push',
      detail: '{"deleted": 0, "uploaded": 1}'
    })
  })

  it('maps missing version tables to MissingTableError', async () => {
    for (const response of [
      json(404, {}),
      json(400, { code: 'PGRST205' }),
      json(400, { code: '42P01' })
    ]) {
      const { client } = await signedIn(() => response)
      await expect(
        client.listVersions({ scope: 'bot', owner: 'o', path: 'SOUL.md' }, ['version'])
      ).rejects.toThrow(MissingTableError)
    }
    const { client } = await signedIn(() => json(400, { code: 'PGRST205' }))
    expect(await client.probeTable('sync_file_versions')).toEqual({ status: 400, missing: true })
  })

  it('refuses table calls before sign-in', async () => {
    const client = new CloudSyncSupabaseClient({
      url: 'https://x',
      publishableKey: KEY,
      fetchImpl: fetch
    })
    await expect(client.listFiles(['scope'])).rejects.toThrow('not signed in')
  })
})
