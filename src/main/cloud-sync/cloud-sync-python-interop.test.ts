import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  renderMcpManifest,
  sanitizeServers,
  sanitizeUrl,
  validateBotJson,
  validateItem
} from '../../shared/cloud-sync/cloud-sync-filters-pure'
import type { RemoteSyncRow } from '../../shared/cloud-sync/cloud-sync-types'
import { undoSnapshot } from './cloud-sync-backups'
import { aadFor, decrypt, encrypt, generateRecoveryKey, keyFingerprint } from './cloud-sync-crypto'
import { executePush } from './cloud-sync-engine'
import { errorMessage } from './cloud-sync-fsutil'
import {
  MemoryRemote,
  makeTempDir,
  removeTempDir,
  sampleHome,
  writeTree
} from './cloud-sync-memory-remote.test-fixture'
import { b64, callPython, pythonAvailable } from './cloud-sync-python-bridge.test-fixture'
import { applySyncDown, planSyncDown } from './cloud-sync-restore'
import { defaultScanRoots, scanLocalFiles } from './cloud-sync-scanner'

const hasPython = await pythonAvailable()
const BOT = '.config/Orca MSW/bots/com-suon'
const key = generateRecoveryKey()
const ITEM = { scope: 'bot', owner: 'com-suon', path: 'memory/ghi-chú.md' }
const PAYLOADS = [
  Buffer.alloc(0),
  Buffer.from('plain ASCII body'),
  Buffer.from('# Nhật ký\nHôm nay trời đẹp — tiếng Việt có dấu ✓\n', 'utf8'),
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff, 0xfe, 0x80, 0x0d, 0x0a])
]

let tmp: string

beforeEach(async () => {
  tmp = await makeTempDir('interop')
})

afterEach(async () => {
  await removeTempDir(tmp)
})

const py = <T>(request: Record<string, unknown>): Promise<T> => callPython<T>(request, tmp)

describe.skipIf(!hasPython)('interop with Python orca-sync', () => {
  it('decrypts what Python encrypts', async () => {
    const items = PAYLOADS.map((data) => ({ ...ITEM, data: b64(data) }))
    const sealed = await py<{ ciphertext: string; nonce: string }[]>({
      op: 'encrypt',
      key: b64(key),
      items
    })
    const aad = aadFor(ITEM.scope, ITEM.owner, ITEM.path)
    sealed.forEach((payload, index) => {
      expect(decrypt(key, payload.ciphertext, payload.nonce, aad)).toEqual(PAYLOADS[index])
    })
  })

  it('Python decrypts what TypeScript encrypts', async () => {
    const aad = aadFor(ITEM.scope, ITEM.owner, ITEM.path)
    const items = PAYLOADS.map((data) => ({ ...ITEM, ...encrypt(key, data, aad) }))
    const plain = await py<string[]>({ op: 'decrypt', key: b64(key), items })
    expect(plain).toEqual(PAYLOADS.map(b64))
  })

  it('computes identical key fingerprints', async () => {
    const keys = [
      Buffer.alloc(32),
      Buffer.alloc(32, 0xff),
      Buffer.from('k'.repeat(32)),
      key,
      generateRecoveryKey()
    ]
    expect(await py<string[]>({ op: 'fingerprint', keys: keys.map(b64) })).toEqual(
      keys.map(keyFingerprint)
    )
  })

  it('makes identical validate_item decisions', async () => {
    const cases = [
      ['bot', 'com-suon', 'SOUL.md'],
      ['bot', 'com-suon', 'bot.json'],
      ['bot', 'com-suon', 'memory/a/b.md'],
      ['bot', 'com-suon', 'AGENTS.md'],
      ['bot', 'com-suon', 'notes.md'],
      ['bot', '.x', 'SOUL.md'],
      ['bot', "it's", 'SOUL.md'],
      ['bot', 'tokens', 'SOUL.md'],
      ['bot', 'com-suon', 'memory/bot.json'],
      ['global_skill', 'claude', 'x/SKILL.md'],
      ['global_skill', 'claude', '../x.md'],
      ['global_skill', 'claude', '/abs.md'],
      ['global_skill', 'claude', 'a\\b.md'],
      ['global_skill', 'claude', 'x/.git/HEAD'],
      ['global_skill', 'claude', 'x/.env.prod'],
      ['global_skill', 'claude', 'cert.P12'],
      ['global_skill', 'claude', 'a.md.remote-1'],
      ['global_skill', 'claude', 'Cookies'],
      ['global_skill', 'claude', 'my_Credential.md'],
      ['global_skill', 'someone', 'x.md'],
      ['mcp_server', 'claude', 'mcp-servers.json'],
      ['mcp_server', 'claude', 'other.json'],
      ['nope', 'claude', 'x.md']
    ] as const
    const reasons = cases.map(([scope, owner, path]) => {
      try {
        validateItem(scope, owner, path)
        return null
      } catch (error) {
        return errorMessage(error)
      }
    })
    expect(await py<(string | null)[]>({ op: 'validate_item', cases })).toEqual(reasons)
  })

  it('makes identical validate_bot_json decisions', async () => {
    const cases = [
      '{"id":"x","name":"y"}',
      '{"id":"x","name":"y","members":[{"id":"m","name":"n"}],"skillProjects":{}}',
      '{"id":"x","name":"y","nested":{"list":[{"apiKey":1}]}}',
      '{"id":"x","name":"y","members":[{"webhookUrl":"https://hooks/SECRET"}]}',
      '{"id":"x","name":"y","b":1,"a":2}',
      '{"id":"x","name":""}',
      '{"name":"y"}',
      '[1,2]',
      '"str"',
      'garbage',
      '﻿{"id":"x","name":"y"}',
      '{"id":"x","name":"y","Authorization":"Bearer z"}'
    ].map((text) => Buffer.from(text, 'utf8'))
    cases.push(Buffer.from([0x7b, 0xff, 0x7d]))
    const expected = cases.map((data) => validateBotJson(data))
    expect(await py<(string | null)[]>({ op: 'validate_bot_json', cases: cases.map(b64) })).toEqual(
      expected
    )
  })

  it('sanitizes MCP URLs and renders byte-identical manifests', async () => {
    const urls = [
      'https://mcp.example.com/mcp/?apiKey=SECRET',
      'https://user:pass@Docs.Example.COM:8443/Path#frag',
      ' http://host ',
      'http://[::1]:3000/x',
      'http://[fe80::1%25eth0]/x',
      'http://[1.2.3.4]/',
      'http://[::1',
      'http://host:080/',
      'http://host:70000/',
      'http://host:abc/',
      'http://h\tost/a\nb',
      'ftp://host/',
      'HTTPS://UPPER.example/x?y',
      'http:///nohost',
      'http://@/x',
      '//host/no-scheme',
      'not a url'
    ]
    expect(await py<(string | null)[]>({ op: 'sanitize_url', urls })).toEqual(urls.map(sanitizeUrl))
    const servers: [unknown, unknown][] = [
      ['zeta', { type: 'http', url: 'https://z.example/mcp?key=1' }],
      ['ålpha', { url: 'https://å.example/ü' }],
      ['local', { type: 'stdio', command: 'x' }],
      ['dup', { url: 'http://first/' }],
      ['dup', { url: 'http://second/' }],
      ['', { url: 'http://empty/' }],
      ['bad', 'nope']
    ]
    const rendered = await py<string>({ op: 'render_manifest', servers })
    expect(rendered).toBe(b64(renderMcpManifest(sanitizeServers(servers))))
  })

  it('scans the same files with the same hashes', async () => {
    const home = join(tmp, 'home')
    await writeTree(home, {
      ...sampleHome(),
      [`${BOT}/bot.json`]: '{"id":"x","name":"y","secretKey":"z"}',
      [`${BOT}/memory/.env`]: 'X=1',
      [`${BOT}/memory/node_modules/x.md`]: 'x',
      '.claude/rules/tokens.md': 'x',
      '.claude/rules/ok/ü.md': 'unicode name',
      '.config/Orca MSW/bots/.hidden/SOUL.md': 'hidden'
    })
    const tsItems = await scanLocalFiles(defaultScanRoots(home))
    const pyItems = await py<string[][]>({ op: 'scan', home })
    expect(tsItems.map((i) => [i.scope, i.owner, i.path, i.sha256])).toEqual(pyItems)
  })

  it('Python restores what TypeScript pushed, and TypeScript restores what Python pushed', async () => {
    const source = join(tmp, 'source')
    await writeTree(source, sampleHome())
    const remote = new MemoryRemote()
    await executePush(await scanLocalFiles(defaultScanRoots(source)), remote, key, 'ts-device')
    const pyTarget = join(tmp, 'py-target')
    const rows = [...remote.files.values()]
    const restored = await py<{ written: number }>({
      op: 'restore',
      key: b64(key),
      rows,
      target: pyTarget,
      config_dir: join(tmp, 'py-config'),
      prefer: 'local'
    })
    expect(restored.written).toBe(rows.length)
    expect(await readFile(join(pyTarget, BOT, 'SOUL.md'), 'utf8')).toBe('soul of com-suon')

    const pyRows = await py<RemoteSyncRow[]>({ op: 'push', key: b64(key), home: source })
    const meta = (row: RemoteSyncRow): unknown[] => [
      row.scope,
      row.owner,
      row.path,
      row.sha256,
      row.updated_at
    ]
    expect(rows.map(meta).sort()).toEqual(pyRows.map(meta).sort())
    const fromPython = new MemoryRemote()
    await fromPython.upsertFiles(pyRows)
    const tsTarget = defaultScanRoots(join(tmp, 'ts-target'))
    const plan = await planSyncDown(fromPython, key, tsTarget)
    await applySyncDown(plan, 'local', join(tmp, 'ts-config'), 'pull')
    const tsAfter = await scanLocalFiles(tsTarget)
    const pyAfter = await scanLocalFiles(defaultScanRoots(pyTarget))
    expect(tsAfter.map((i) => [i.path, i.sha256])).toEqual(pyAfter.map((i) => [i.path, i.sha256]))
    const micros = (sec: number): number => Math.round(sec * 1e6)
    expect(tsAfter.map((i) => micros(i.mtimeSec))).toEqual(pyAfter.map((i) => micros(i.mtimeSec)))
  })

  it('Python undoes a TypeScript snapshot, and TypeScript undoes a Python snapshot', async () => {
    const source = join(tmp, 'source')
    await writeTree(source, sampleHome())
    const remote = new MemoryRemote()
    await executePush(await scanLocalFiles(defaultScanRoots(source)), remote, key, 'ts-device')
    const target = defaultScanRoots(join(tmp, 'target'))
    const soul = join(target.homeDir, BOT, 'SOUL.md')
    const config = join(tmp, 'config')

    await writeTree(target.homeDir, { [`${BOT}/SOUL.md`]: 'local soul' })
    await applySyncDown(await planSyncDown(remote, key, target), 'remote', config, 'pull')
    expect(await readFile(soul, 'utf8')).toBe('soul of com-suon')
    const pyUndo = await py<{ restored: number; removed: number }>({
      op: 'undo',
      config_dir: config
    })
    expect(pyUndo).toMatchObject({ restored: 1, removed: 9 })
    expect(await readFile(soul, 'utf8')).toBe('local soul')
    expect((await scanLocalFiles(target)).map((i) => i.path)).toEqual(['SOUL.md'])

    await writeFile(soul, 'local soul again')
    await py({
      op: 'restore',
      key: b64(key),
      rows: [...remote.files.values()],
      target: target.homeDir,
      config_dir: config,
      prefer: 'newer'
    })
    expect(await readFile(soul, 'utf8')).toBe('local soul again')
    const tsUndo = await undoSnapshot(config)
    expect(tsUndo).toMatchObject({ restored: 1, removed: 10 })
    expect(await readFile(soul, 'utf8')).toBe('local soul again')
    expect((await scanLocalFiles(target)).map((i) => i.path)).toEqual(['SOUL.md'])
  })
})
