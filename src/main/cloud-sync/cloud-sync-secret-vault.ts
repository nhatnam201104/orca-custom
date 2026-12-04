// Cloud Sync secrets sealed only through Orca's SecretStore; refuses any plaintext/obfuscated fallback.
import { readFile } from 'node:fs/promises'
import { KEY_BYTES } from '../../shared/cloud-sync/cloud-sync-constants'
import { isPlainObject } from '../../shared/cloud-sync/cloud-sync-python-json'
import { SecretVaultError } from '../../shared/cloud-sync/cloud-sync-types'
import {
  getSecretStore,
  type SecretSealing,
  type SecretStore
} from '../../shared/secure-storage/secret-store'
import { decodeRecoveryKey, encodeRecoveryKey, keyFingerprint } from './cloud-sync-crypto'
import { errorCode, writePrivateFile } from './cloud-sync-fsutil'

export const CLOUD_SYNC_SECRET_NAMES = [
  'recoveryKeyB64',
  'supabaseRefreshToken',
  'supabasePassword'
] as const
export type CloudSyncSecretName = (typeof CLOUD_SYNC_SECRET_NAMES)[number]

export const VAULT_VERSION = 1
export const VAULT_FORMAT = 'orca-secret-store-v1'

/** Refusal reason when the store cannot seal strongly enough, or null when it can. */
export type SealingPolicy = (store: SecretStore) => string | null

const KEYCHAIN_REMEDIATION =
  'Cloud Sync stores its recovery key and sign-in only in the OS keychain. Install and unlock ' +
  'gnome-keyring or KWallet (Linux), or unlock the login keychain (macOS), then restart Orca.'

export const requireOsKeychain: SealingPolicy = (store) => {
  if (!store.isEncryptionAvailable()) {
    return 'the OS keychain is unavailable'
  }
  const sealing = store.describeSealing?.()
  if (!sealing) {
    return 'this host cannot report how secrets are sealed'
  }
  if (sealing.kind === 'none') {
    return sealing.reason
  }
  return sealing.kind === 'os-keychain' ? null : 'secrets would only be obfuscated with a host key'
}

export type CloudSyncVaultStatus = {
  readonly hasRecoveryKey: boolean
  readonly recoveryKeyFingerprint: string | null
  readonly hasCredentials: boolean
  readonly hasRefreshToken: boolean
  readonly hasPassword: boolean
  readonly sealing: SecretSealing
  /** Null when new secrets can be stored; otherwise why the vault refuses writes. */
  readonly writeRefusal: string | null
  /** Set when stored secrets exist but could not be unsealed or parsed. */
  readonly error: string | null
}

export type CloudSyncCredentials = {
  readonly refreshToken: string | null
  readonly password: string | null
}

export type SecretVaultOptions = {
  readonly filePath: string
  readonly secretStore?: SecretStore
  readonly sealingPolicy?: SealingPolicy
}

type Ciphertexts = Partial<Record<CloudSyncSecretName, string>>

function isSecretName(name: string): name is CloudSyncSecretName {
  return CLOUD_SYNC_SECRET_NAMES.some((known) => known === name)
}

export class CloudSyncSecretVault {
  private readonly filePath: string
  private readonly explicitStore: SecretStore | undefined
  private readonly sealingPolicy: SealingPolicy

  constructor(options: SecretVaultOptions) {
    this.filePath = options.filePath
    this.explicitStore = options.secretStore
    this.sealingPolicy = options.sealingPolicy ?? requireOsKeychain
  }

  private store(): SecretStore {
    return this.explicitStore ?? getSecretStore()
  }

  private sealing(): SecretSealing {
    const store = this.store()
    return store.describeSealing?.() ?? { kind: 'none', reason: 'sealing is not reported' }
  }

  private async readVault(): Promise<Ciphertexts> {
    let raw: unknown
    try {
      raw = JSON.parse(await readFile(this.filePath, 'utf8'))
    } catch (error) {
      if (errorCode(error) === 'ENOENT') {
        return {}
      }
      throw new SecretVaultError(
        'the Cloud Sync secret vault is unreadable; refusing to overwrite it'
      )
    }
    if (!isPlainObject(raw) || raw.format !== VAULT_FORMAT || !isPlainObject(raw.ciphertexts)) {
      throw new SecretVaultError(
        'the Cloud Sync secret vault has an unknown format; refusing to overwrite it'
      )
    }
    const ciphertexts: Ciphertexts = {}
    for (const [name, value] of Object.entries(raw.ciphertexts)) {
      if (isSecretName(name) && typeof value === 'string') {
        ciphertexts[name] = value
      }
    }
    return ciphertexts
  }

  private async writeVault(ciphertexts: Ciphertexts): Promise<void> {
    const payload = { version: VAULT_VERSION, format: VAULT_FORMAT, ciphertexts }
    await writePrivateFile(this.filePath, Buffer.from(`${JSON.stringify(payload, null, 2)}\n`))
  }

  private async seal(plainText: string): Promise<string> {
    const store = this.store()
    try {
      const sealed = store.encryptStringAsync
        ? await store.encryptStringAsync(plainText)
        : store.encryptString(plainText)
      return sealed.toString('base64')
    } catch {
      throw new SecretVaultError('the OS keychain failed to seal a Cloud Sync secret')
    }
  }

  /** Set (string) or delete (null) secrets; undefined leaves a secret unchanged. */
  async update(changes: Partial<Record<CloudSyncSecretName, string | null>>): Promise<void> {
    const sets = Object.values(changes).some((value) => typeof value === 'string')
    if (sets) {
      const refusal = this.sealingPolicy(this.store())
      if (refusal !== null) {
        throw new SecretVaultError(`${KEYCHAIN_REMEDIATION} (${refusal})`)
      }
    }
    const next: Ciphertexts = { ...(await this.readVault()) }
    for (const name of CLOUD_SYNC_SECRET_NAMES) {
      const value = changes[name]
      if (value === null) {
        delete next[name]
      } else if (typeof value === 'string') {
        next[name] = await this.seal(value)
      }
    }
    await this.writeVault(next)
  }

  private async unseal(name: CloudSyncSecretName): Promise<string | null> {
    const sealed = (await this.readVault())[name]
    if (sealed === undefined) {
      return null
    }
    try {
      return this.store().decryptString(Buffer.from(sealed, 'base64'))
    } catch {
      throw new SecretVaultError(`could not unseal the stored Cloud Sync ${name}`)
    }
  }

  async storeRecoveryKey(key: Uint8Array): Promise<void> {
    if (key.length !== KEY_BYTES) {
      throw new SecretVaultError(`recovery key must be ${KEY_BYTES} bytes`)
    }
    await this.update({ recoveryKeyB64: encodeRecoveryKey(key) })
  }

  /** Main-process only: raw key bytes for encrypt/decrypt. */
  async getRecoveryKeyBytes(): Promise<Buffer | null> {
    const text = await this.unseal('recoveryKeyB64')
    return text === null ? null : decodeRecoveryKey(text, 'the Cloud Sync vault')
  }

  /** For an explicit user-initiated export only. */
  async exportRecoveryKeyB64(): Promise<string | null> {
    const key = await this.getRecoveryKeyBytes()
    return key === null ? null : encodeRecoveryKey(key)
  }

  async storeCredentials(credentials: {
    refreshToken?: string | null
    password?: string | null
  }): Promise<void> {
    await this.update({
      supabaseRefreshToken: credentials.refreshToken,
      supabasePassword: credentials.password
    })
  }

  async getCredentials(): Promise<CloudSyncCredentials> {
    return {
      refreshToken: await this.unseal('supabaseRefreshToken'),
      password: await this.unseal('supabasePassword')
    }
  }

  async clear(): Promise<void> {
    await this.update({ recoveryKeyB64: null, supabaseRefreshToken: null, supabasePassword: null })
  }

  /** Safe metadata only; never returns secret values. */
  async status(): Promise<CloudSyncVaultStatus> {
    const sealing = this.sealing()
    const writeRefusal = this.sealingPolicy(this.store())
    let ciphertexts: Ciphertexts = {}
    let fingerprint: string | null = null
    let error: string | null = null
    try {
      ciphertexts = await this.readVault()
      const key = await this.getRecoveryKeyBytes()
      fingerprint = key && keyFingerprint(key)
    } catch (caught) {
      error = caught instanceof Error ? caught.message : 'the Cloud Sync vault could not be read'
    }
    return {
      hasRecoveryKey: ciphertexts.recoveryKeyB64 !== undefined,
      recoveryKeyFingerprint: fingerprint,
      hasCredentials:
        ciphertexts.supabaseRefreshToken !== undefined ||
        ciphertexts.supabasePassword !== undefined,
      hasRefreshToken: ciphertexts.supabaseRefreshToken !== undefined,
      hasPassword: ciphertexts.supabasePassword !== undefined,
      sealing,
      writeRefusal,
      error
    }
  }
}
