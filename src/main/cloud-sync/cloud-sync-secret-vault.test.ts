import { readFile, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { SecretVaultError } from '../../shared/cloud-sync/cloud-sync-types'
import type { SecretSealing, SecretStore } from '../../shared/secure-storage/secret-store'
import { generateRecoveryKey, keyFingerprint } from './cloud-sync-crypto'
import { makeTempDir, removeTempDir } from './cloud-sync-memory-remote.test-fixture'
import { errorMessage } from './cloud-sync-fsutil'
import { CloudSyncSecretVault } from './cloud-sync-secret-vault'

const REFRESH = 'refresh-TOKEN-value-123'
const PASSWORD = 'hunter2-PASSWORD-value'

/** Reversible stand-in for safeStorage: plaintext never appears verbatim in sealed bytes. */
function fakeStore(sealing: SecretSealing, available = true): SecretStore {
  const flip = (buffer: Buffer): Buffer => Buffer.from(buffer.map((byte) => byte ^ 0x5a))
  return {
    isEncryptionAvailable: () => available,
    encryptString: (text) => flip(Buffer.from(`sealed:${text}`, 'utf8')),
    decryptString: (cipher) => {
      const text = flip(cipher).toString('utf8')
      if (!text.startsWith('sealed:')) {
        throw new Error(`cannot decrypt ${text}`)
      }
      return text.slice('sealed:'.length)
    },
    describeProtectionGap: () => (sealing.kind === 'os-keychain' ? null : 'weak'),
    describeSealing: () => sealing
  }
}

let dir: string
let filePath: string

beforeEach(async () => {
  dir = await makeTempDir('vault')
  filePath = join(dir, 'cloud-sync', 'secrets.json')
})

afterEach(async () => {
  await removeTempDir(dir)
})

describe('CloudSyncSecretVault', () => {
  it('round-trips secrets through the OS keychain store into a private file', async () => {
    const vault = new CloudSyncSecretVault({
      filePath,
      secretStore: fakeStore({ kind: 'os-keychain' })
    })
    const key = generateRecoveryKey()
    await vault.storeRecoveryKey(key)
    await vault.storeCredentials({ refreshToken: REFRESH, password: PASSWORD })

    expect(await vault.getRecoveryKeyBytes()).toEqual(key)
    expect(await vault.exportRecoveryKeyB64()).toBe(key.toString('base64'))
    expect(await vault.getCredentials()).toEqual({ refreshToken: REFRESH, password: PASSWORD })

    const text = await readFile(filePath, 'utf8')
    const parsed = JSON.parse(text)
    expect(parsed).toMatchObject({ version: 1, format: 'orca-secret-store-v1' })
    expect(Object.keys(parsed.ciphertexts).sort()).toEqual([
      'recoveryKeyB64',
      'supabasePassword',
      'supabaseRefreshToken'
    ])
    for (const secret of [REFRESH, PASSWORD, key.toString('base64')]) {
      expect(text).not.toContain(secret)
    }
    if (process.platform !== 'win32') {
      expect((await stat(filePath)).mode & 0o777).toBe(0o600)
    }

    const status = await vault.status()
    expect(status).toMatchObject({
      hasRecoveryKey: true,
      recoveryKeyFingerprint: keyFingerprint(key),
      hasCredentials: true,
      writeRefusal: null,
      error: null
    })
    expect(JSON.stringify(status)).not.toContain(REFRESH)

    await vault.storeCredentials({ password: null })
    expect(await vault.getCredentials()).toEqual({ refreshToken: REFRESH, password: null })
    await vault.clear()
    expect(await vault.status()).toMatchObject({ hasRecoveryKey: false, hasCredentials: false })
  })

  it.each<[string, SecretStore]>([
    ['unavailable keychain', fakeStore({ kind: 'none', reason: 'keyring unavailable' }, false)],
    ['Linux basic_text', fakeStore({ kind: 'none', reason: 'obfuscated with a built-in key' })],
    ['host key', fakeStore({ kind: 'host-key', warning: 'any local user' })]
  ])('refuses to write with %s and never writes plaintext', async (_label, store) => {
    const vault = new CloudSyncSecretVault({ filePath, secretStore: store })
    const failure = await vault.storeCredentials({ password: PASSWORD }).catch((e: unknown) => e)
    expect(failure).toBeInstanceOf(SecretVaultError)
    expect(errorMessage(failure)).toContain('OS keychain')
    expect(errorMessage(failure)).not.toContain(PASSWORD)
    await expect(stat(filePath)).rejects.toMatchObject({ code: 'ENOENT' })
    expect((await vault.status()).writeRefusal).not.toBeNull()
  })

  it('refuses to overwrite an unreadable or foreign vault file', async () => {
    const vault = new CloudSyncSecretVault({
      filePath,
      secretStore: fakeStore({ kind: 'os-keychain' })
    })
    await vault.storeCredentials({ refreshToken: REFRESH })
    await writeFile(filePath, '{corrupt')
    await expect(vault.storeCredentials({ password: PASSWORD })).rejects.toThrow(
      'refusing to overwrite'
    )
    expect(await readFile(filePath, 'utf8')).toBe('{corrupt')
    await writeFile(filePath, JSON.stringify({ format: 'something-else', ciphertexts: {} }))
    await expect(vault.storeRecoveryKey(generateRecoveryKey())).rejects.toThrow('unknown format')
  })

  it('reports unseal failures without leaking secrets', async () => {
    const vault = new CloudSyncSecretVault({
      filePath,
      secretStore: fakeStore({ kind: 'os-keychain' })
    })
    const garbage = Buffer.from(`not-sealed ${PASSWORD}`).toString('base64')
    await vault.storeCredentials({ refreshToken: REFRESH })
    const parsed = JSON.parse(await readFile(filePath, 'utf8'))
    parsed.ciphertexts.supabasePassword = garbage
    await writeFile(filePath, JSON.stringify(parsed))
    const failure = await vault.getCredentials().catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(SecretVaultError)
    expect(errorMessage(failure)).not.toContain(PASSWORD)
    expect(errorMessage(failure)).not.toContain(REFRESH)
  })

  it('rejects recovery keys of the wrong size', async () => {
    const vault = new CloudSyncSecretVault({
      filePath,
      secretStore: fakeStore({ kind: 'os-keychain' })
    })
    await expect(vault.storeRecoveryKey(Buffer.alloc(16))).rejects.toThrow(SecretVaultError)
  })
})
