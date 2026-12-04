// AES-256-GCM matching Python `cryptography` AESGCM: ciphertext = payload || 16-byte tag, base64.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import {
  AUTH_TAG_BYTES,
  FINGERPRINT_CHARS,
  KEY_BYTES,
  NONCE_BYTES
} from '../../shared/cloud-sync/cloud-sync-constants'
import { DecryptionError, RecoveryKeyError } from '../../shared/cloud-sync/cloud-sync-types'

export type EncryptedPayload = { readonly ciphertext: string; readonly nonce: string }

const CIPHER = 'aes-256-gcm'
const STRICT_BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/

/** Python `base64.b64decode(text, validate=True)`; null when the text is not canonical base64. */
export function strictBase64Decode(text: string): Buffer | null {
  return STRICT_BASE64.test(text) ? Buffer.from(text, 'base64') : null
}

export function generateRecoveryKey(): Buffer {
  return randomBytes(KEY_BYTES)
}

export function encodeRecoveryKey(key: Uint8Array): string {
  return Buffer.from(key).toString('base64')
}

export function decodeRecoveryKey(text: string, source = 'input'): Buffer {
  const key = strictBase64Decode(text.trim())
  if (key === null) {
    throw new RecoveryKeyError(`recovery key in ${source} is not valid base64`)
  }
  if (key.length !== KEY_BYTES) {
    throw new RecoveryKeyError(`recovery key in ${source} is not ${KEY_BYTES} bytes`)
  }
  return key
}

export function sha256Hex(data: Uint8Array): string {
  return createHash('sha256').update(data).digest('hex')
}

/** Same as Python `orca_sync.doctor.fingerprint`: first 12 hex chars of sha256(key). */
export function keyFingerprint(key: Uint8Array): string {
  return sha256Hex(key).slice(0, FINGERPRINT_CHARS)
}

export function aadFor(scope: string, owner: string, path: string): Buffer {
  return Buffer.from(`${scope}:${owner}:${path}`, 'utf8')
}

function assertKey(key: Uint8Array): void {
  if (key.length !== KEY_BYTES) {
    throw new RecoveryKeyError(`recovery key is not ${KEY_BYTES} bytes`)
  }
}

export function encrypt(key: Uint8Array, plaintext: Uint8Array, aad: Uint8Array): EncryptedPayload {
  assertKey(key)
  const nonce = randomBytes(NONCE_BYTES)
  const cipher = createCipheriv(CIPHER, key, nonce, { authTagLength: AUTH_TAG_BYTES })
  cipher.setAAD(aad)
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final(), cipher.getAuthTag()])
  return { ciphertext: encrypted.toString('base64'), nonce: nonce.toString('base64') }
}

const DECRYPTION_FAILED = 'decryption failed (wrong key or tampered data)'

export function decrypt(
  key: Uint8Array,
  ciphertextB64: string,
  nonceB64: string,
  aad: Uint8Array
): Buffer {
  if (typeof ciphertextB64 !== 'string' || typeof nonceB64 !== 'string') {
    throw new DecryptionError(DECRYPTION_FAILED)
  }
  const nonce = strictBase64Decode(nonceB64)
  const raw = strictBase64Decode(ciphertextB64)
  if (
    key.length !== KEY_BYTES ||
    nonce === null ||
    raw === null ||
    nonce.length !== NONCE_BYTES ||
    raw.length < AUTH_TAG_BYTES
  ) {
    throw new DecryptionError(DECRYPTION_FAILED)
  }
  try {
    const decipher = createDecipheriv(CIPHER, key, nonce, { authTagLength: AUTH_TAG_BYTES })
    decipher.setAAD(aad)
    decipher.setAuthTag(raw.subarray(raw.length - AUTH_TAG_BYTES))
    return Buffer.concat([
      decipher.update(raw.subarray(0, raw.length - AUTH_TAG_BYTES)),
      decipher.final()
    ])
  } catch {
    throw new DecryptionError(DECRYPTION_FAILED)
  }
}
