// Supabase sign-in for the desktop service: the access token lives only in memory, the rotating
// refresh token only in the OS-keychain vault, and the password is never stored.
import type { CloudSyncPublicConfig } from '../../shared/cloud-sync/cloud-sync-ipc-types'
import { CloudSyncError, type CloudSyncAuthSession } from '../../shared/cloud-sync/cloud-sync-types'
import { errorMessage } from './cloud-sync-fsutil'
import type { VersionedRemote } from './cloud-sync-remote'
import type { CloudSyncSecretVault } from './cloud-sync-secret-vault'
import { CloudSyncSupabaseClient } from './cloud-sync-supabase'

/** Refresh before the access token is this close to expiring. */
export const SESSION_REFRESH_MARGIN_SEC = 60

/** What the service needs of `CloudSyncSupabaseClient`; tests pass an in-memory double. */
export type CloudSyncClient = VersionedRemote &
  Pick<
    CloudSyncSupabaseClient,
    'signInWithPassword' | 'refreshSession' | 'currentSession' | 'useSession'
  >

export type CloudSyncClientFactory = (config: {
  url: string
  publishableKey: string
}) => CloudSyncClient

export const defaultClientFactory: CloudSyncClientFactory = ({ url, publishableKey }) =>
  new CloudSyncSupabaseClient({ url, publishableKey })

/** A message meant for the user as is. */
export class CloudSyncUserError extends CloudSyncError {}

export function sessionIsFresh(session: CloudSyncAuthSession | null, nowSec: number): boolean {
  if (session === null) {
    return false
  }
  return session.expiresAt === null || session.expiresAt - nowSec > SESSION_REFRESH_MARGIN_SEC
}

export function requireConnection(config: CloudSyncPublicConfig): void {
  if (!config.supabaseUrl || !config.publishableKey) {
    throw new CloudSyncUserError('Enter the Supabase URL and publishable key first.')
  }
}

export class CloudSyncAuth {
  private client: CloudSyncClient | null = null
  private clientKey = ''
  private refreshing: Promise<CloudSyncClient> | null = null

  constructor(
    private readonly vault: CloudSyncSecretVault,
    private readonly factory: CloudSyncClientFactory,
    private readonly nowSec: () => number
  ) {}

  /** The client for these settings; a changed URL or key drops the old session. */
  clientFor(config: CloudSyncPublicConfig): CloudSyncClient {
    requireConnection(config)
    const key = `${config.supabaseUrl}\n${config.publishableKey}`
    if (this.client === null || this.clientKey !== key) {
      this.client = this.factory({ url: config.supabaseUrl, publishableKey: config.publishableKey })
      this.clientKey = key
    }
    return this.client
  }

  session(): CloudSyncAuthSession | null {
    return this.client?.currentSession() ?? null
  }

  async signIn(
    config: CloudSyncPublicConfig,
    email: string,
    password: string
  ): Promise<CloudSyncAuthSession> {
    const refusal = (await this.vault.status()).writeRefusal
    if (refusal !== null) {
      throw new CloudSyncUserError(
        `Cloud Sync keeps its sign-in only in the OS keychain, which is unavailable (${refusal}).`
      )
    }
    this.client = null
    const session = await this.clientFor(config).signInWithPassword(email, password)
    await this.vault.storeCredentials({ refreshToken: session.refreshToken, password: null })
    return session
  }

  async signOut(): Promise<void> {
    this.client = null
    this.clientKey = ''
    await this.vault.storeCredentials({ refreshToken: null, password: null })
  }

  /** A client with a usable session: reuse it, else refresh from the vault and store the rotated token. */
  async authenticated(config: CloudSyncPublicConfig): Promise<CloudSyncClient> {
    const client = this.clientFor(config)
    if (sessionIsFresh(client.currentSession(), this.nowSec())) {
      return client
    }
    // One refresh at a time: Supabase rotates the token, so a second use of the old one can fail.
    this.refreshing ??= this.refresh(client).finally(() => {
      this.refreshing = null
    })
    return this.refreshing
  }

  private async refresh(client: CloudSyncClient): Promise<CloudSyncClient> {
    const { refreshToken } = await this.vault.getCredentials()
    if (!refreshToken) {
      throw new CloudSyncUserError('Please sign in to Supabase first.')
    }
    let session: CloudSyncAuthSession
    try {
      session = await client.refreshSession(refreshToken)
    } catch (error) {
      throw new CloudSyncUserError(
        `The Supabase session could not be renewed; sign in again. (${errorMessage(error)})`
      )
    }
    if (session.refreshToken !== refreshToken) {
      await this.vault.storeCredentials({ refreshToken: session.refreshToken })
    }
    return client
  }
}
