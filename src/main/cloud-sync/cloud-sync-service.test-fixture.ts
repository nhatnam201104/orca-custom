import { SupabaseError, type CloudSyncAuthSession } from '../../shared/cloud-sync/cloud-sync-types'
import type { SecretStore } from '../../shared/secure-storage/secret-store'
import type { CloudSyncClient, CloudSyncClientFactory } from './cloud-sync-auth'
import { MemoryRemote } from './cloud-sync-memory-remote.test-fixture'

export const TEST_EMAIL = 'owner@example.com'
export const TEST_PASSWORD = 'Correct-Horse-Battery-9'
export const TEST_URL = 'https://project-ref.supabase.co'
export const TEST_PUBLISHABLE_KEY = 'sb_publishable_test-key'

/** Reversible stand-in for safeStorage that reports OS-keychain sealing. */
export function keychainStore(available = true): SecretStore {
  const flip = (buffer: Buffer): Buffer => Buffer.from(buffer.map((byte) => byte ^ 0x5a))
  return {
    isEncryptionAvailable: () => available,
    encryptString: (text) => flip(Buffer.from(`sealed:${text}`, 'utf8')),
    decryptString: (cipher) => flip(cipher).toString('utf8').slice('sealed:'.length),
    describeProtectionGap: () => null,
    describeSealing: () =>
      available ? { kind: 'os-keychain' } : { kind: 'none', reason: 'no keyring' }
  }
}

/** One Supabase project: the sync tables plus an auth server that rotates refresh tokens. */
export class FakeSupabaseServer extends MemoryRemote {
  readonly liveRefreshTokens = new Set<string>()
  readonly issuedTokens: string[] = []
  refreshCalls = 0
  signInCalls = 0
  private issued = 0

  constructor(readonly nowSec: () => number) {
    super()
  }

  issue(): CloudSyncAuthSession {
    this.issued++
    const refreshToken = `Refresh${this.issued}Tok9xQ`
    const accessToken = `Access${this.issued}Tok7zP`
    this.liveRefreshTokens.add(refreshToken)
    this.issuedTokens.push(refreshToken, accessToken)
    return {
      userId: 'user-1',
      email: TEST_EMAIL,
      accessToken,
      refreshToken,
      expiresAt: this.nowSec() + 3600
    }
  }
}

/** A client per service, like `CloudSyncSupabaseClient`, against the shared fake server. */
export function fakeClientFactory(server: FakeSupabaseServer): CloudSyncClientFactory {
  return ({ url, publishableKey }) => {
    if (url !== TEST_URL || publishableKey !== TEST_PUBLISHABLE_KEY) {
      throw new Error('unexpected Supabase project')
    }
    let session: CloudSyncAuthSession | null = null
    const client: CloudSyncClient = {
      listFiles: (columns, activeOnly) => server.listFiles(columns, activeOnly),
      upsertFiles: (rows) => server.upsertFiles(rows),
      insertLog: (device, action, detail) => server.insertLog(device, action, detail),
      listVersions: (fileKey, columns, version) => server.listVersions(fileKey, columns, version),
      currentSession: () => session,
      useSession: (next) => {
        session = next
      },
      signInWithPassword: async (email, password) => {
        server.signInCalls++
        if (email !== TEST_EMAIL || password !== TEST_PASSWORD) {
          throw new SupabaseError('sign-in failed (HTTP 400: Invalid login credentials)')
        }
        session = server.issue()
        return session
      },
      refreshSession: async (refreshToken) => {
        server.refreshCalls++
        if (!server.liveRefreshTokens.delete(refreshToken)) {
          throw new SupabaseError('session refresh failed (HTTP 400: Invalid Refresh Token)')
        }
        session = server.issue()
        return session
      }
    }
    return client
  }
}
