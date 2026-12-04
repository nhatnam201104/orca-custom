import { describe, expect, it } from 'vitest'
import { DecryptionError, RecoveryKeyError } from '../../shared/cloud-sync/cloud-sync-types'
import {
  aadFor,
  decodeRecoveryKey,
  decrypt,
  encodeRecoveryKey,
  encrypt,
  generateRecoveryKey,
  keyFingerprint,
  sha256Hex
} from './cloud-sync-crypto'

const KNOWN_KEY = Buffer.alloc(32, 7)
const PAYLOADS: [string, Buffer][] = [
  ['empty', Buffer.alloc(0)],
  ['ascii', Buffer.from('hello world')],
  ['utf8', Buffer.from('# Ghi chú\nTiếng Việt có dấu — ✓\n', 'utf8')],
  ['binary', Buffer.from([0, 255, 128, 1, 2, 3, 0x89, 0x50, 0x4e, 0x47])]
]

describe('recovery key', () => {
  it('generates, encodes and decodes 32-byte keys', () => {
    const key = generateRecoveryKey()
    expect(key).toHaveLength(32)
    expect(decodeRecoveryKey(`  ${encodeRecoveryKey(key)}\n`)).toEqual(key)
  })

  it.each([
    ['not base64', '!!!!'],
    ['unpadded', 'AAAA'.repeat(10).slice(0, 43)],
    ['url-safe alphabet', `${'_'.repeat(43)}=`],
    ['wrong length', Buffer.alloc(16).toString('base64')]
  ])('rejects %s', (_label, text) => {
    expect(() => decodeRecoveryKey(text, 'test')).toThrow(RecoveryKeyError)
  })

  it('fingerprints as sha256 hex prefix', () => {
    expect(keyFingerprint(KNOWN_KEY)).toBe(sha256Hex(KNOWN_KEY).slice(0, 12))
    expect(sha256Hex(Buffer.from('abc'))).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
    )
  })
})

describe('AES-256-GCM', () => {
  const aad = aadFor('bot', 'com-suon', 'SOUL.md')

  it('builds AAD as scope:owner:path UTF-8', () => {
    expect(aadFor('bot', 'bé', 'a.md').toString('utf8')).toBe('bot:bé:a.md')
  })

  it.each(PAYLOADS)('round-trips %s payloads', (_label, payload) => {
    const sealed = encrypt(KNOWN_KEY, payload, aad)
    expect(Buffer.from(sealed.nonce, 'base64')).toHaveLength(12)
    expect(Buffer.from(sealed.ciphertext, 'base64')).toHaveLength(payload.length + 16)
    expect(decrypt(KNOWN_KEY, sealed.ciphertext, sealed.nonce, aad)).toEqual(payload)
  })

  it('uses a fresh nonce per encryption', () => {
    const a = encrypt(KNOWN_KEY, Buffer.from('x'), aad)
    const b = encrypt(KNOWN_KEY, Buffer.from('x'), aad)
    expect(a.nonce).not.toBe(b.nonce)
  })

  it('rejects wrong key, wrong AAD and tampering', () => {
    const sealed = encrypt(KNOWN_KEY, Buffer.from('secret body'), aad)
    const raw = Buffer.from(sealed.ciphertext, 'base64')
    const flip = (index: number): string => {
      const copy = Buffer.from(raw)
      copy[index] ^= 1
      return copy.toString('base64')
    }
    const cases: [Buffer, string, string, Buffer][] = [
      [Buffer.alloc(32, 8), sealed.ciphertext, sealed.nonce, aad],
      [KNOWN_KEY, sealed.ciphertext, sealed.nonce, aadFor('bot', 'com-suon', 'MEMORY.md')],
      [KNOWN_KEY, flip(0), sealed.nonce, aad],
      [KNOWN_KEY, flip(raw.length - 1), sealed.nonce, aad],
      [KNOWN_KEY, raw.subarray(0, 15).toString('base64'), sealed.nonce, aad],
      [KNOWN_KEY, sealed.ciphertext, Buffer.alloc(16).toString('base64'), aad],
      [KNOWN_KEY, `${sealed.ciphertext}*`, sealed.nonce, aad],
      [Buffer.alloc(16), sealed.ciphertext, sealed.nonce, aad]
    ]
    for (const [key, ciphertext, nonce, context] of cases) {
      expect(() => decrypt(key, ciphertext, nonce, context)).toThrow(DecryptionError)
    }
  })
})
