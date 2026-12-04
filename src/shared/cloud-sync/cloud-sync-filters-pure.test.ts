import { describe, expect, it } from 'vitest'
import {
  compareHashes,
  fileKeyId,
  parseFileKey,
  rejectionReason,
  relativeDestination,
  renderMcpManifest,
  sanitizeServers,
  sanitizeUrl,
  validateBotJson,
  validateItem
} from './cloud-sync-filters-pure'
import { pythonJsonDumps } from './cloud-sync-python-json'
import { PathRejectedError } from './cloud-sync-types'

describe('validateItem allowlist', () => {
  it.each([
    ['bot', 'com-suon', 'SOUL.md'],
    ['bot', 'com-suon', 'bot.json'],
    ['bot', 'com-suon', 'memory/journal/2026-12.md'],
    ['bot', 'com-suon', 'skills/correct/SKILL.md'],
    ['global_skill', 'claude', 'notebooklm/images/example.png'],
    ['global_rule', 'claude', 'common/agents.md'],
    ['mcp_server', 'claude', 'mcp-servers.json']
  ])('accepts %s/%s/%s', (scope, owner, path) => {
    expect(validateItem(scope, owner, path)).toEqual(path.split('/'))
  })

  it.each([
    ['nope', 'claude', 'x.md', 'unknown scope'],
    ['bot', 'com-suon', 'AGENTS.md', 'forbidden name'],
    ['bot', 'com-suon', 'CLAUDE.md', 'forbidden name'],
    ['bot', 'com-suon', 'notes.md', 'not in the bot allowlist'],
    ['bot', 'com-suon', 'memory/bot.json', 'only allowed at a bot root'],
    ['bot', '.hidden', 'SOUL.md', 'invalid bot name'],
    ['bot', 'a/b', 'SOUL.md', 'invalid bot name'],
    ['bot', 'node_modules', 'SOUL.md', 'excluded directory'],
    ['global_skill', 'someone', 'x.md', "requires owner 'claude'"],
    ['global_skill', 'claude', 'bot.json', 'only allowed at a bot root'],
    ['mcp_server', 'claude', 'other.json', 'only allows'],
    ['global_skill', 'claude', '/etc/passwd', 'absolute or malformed'],
    ['global_skill', 'claude', 'a\\b.md', 'absolute or malformed'],
    ['global_skill', 'claude', 'a\0b.md', 'absolute or malformed'],
    ['global_skill', 'claude', '../escape.md', 'unsafe path segment'],
    ['global_skill', 'claude', 'a//b.md', 'unsafe path segment'],
    ['global_skill', 'claude', 'a/./b.md', 'unsafe path segment'],
    ['global_skill', 'claude', 'x/.git/config', 'excluded directory'],
    ['global_skill', 'claude', 'x/.env', 'forbidden file type'],
    ['global_skill', 'claude', 'x/.env.local', 'forbidden file type'],
    ['global_skill', 'claude', 'id.PEM', 'forbidden file type'],
    ['global_skill', 'claude', 'data.sqlite-wal', 'forbidden file type'],
    ['global_skill', 'claude', 'SKILL.md.conflict', 'forbidden file type'],
    ['global_skill', 'claude', 'SKILL.md.remote-20261204T000000Z', 'conflict sidecar'],
    ['global_skill', 'claude', 'my-Token-notes.md', 'forbidden pattern'],
    ['global_skill', 'claude', 'credentials/x.md', 'forbidden pattern']
  ])('rejects %s/%s/%s (%s)', (scope, owner, path, reason) => {
    expect(() => validateItem(scope, owner, path)).toThrow(PathRejectedError)
    expect(() => validateItem(scope, owner, path)).toThrow(reason)
  })

  it('reports reasons with Python repr quoting', () => {
    expect(rejectionReason(['ok', "it's.key"])).toBe(`forbidden file type "it's.key"`)
    expect(rejectionReason([])).toBe('empty path')
  })
})

describe('validateBotJson', () => {
  it('accepts a minimal and a fully allowlisted bot.json', () => {
    expect(validateBotJson('{"id":"x","name":"Bot"}')).toBeNull()
    const full = {
      id: 'x',
      name: 'Bot',
      agent: 'claude',
      avatar: 'a.png',
      members: [{ id: 'm', name: 'Member' }],
      skillProjects: { alpha: { enabled: true } }
    }
    expect(validateBotJson(new TextEncoder().encode(JSON.stringify(full)))).toBeNull()
  })

  it.each([
    ['[]', 'not a valid JSON object'],
    ['not json', 'not a valid JSON object'],
    ['﻿{"id":"x","name":"y"}', 'not a valid JSON object'],
    ['{"id":"x"}', "missing required string field 'id' or 'name'"],
    ['{"id":"","name":"y"}', "missing required string field 'id' or 'name'"],
    ['{"id":1,"name":"y"}', "missing required string field 'id' or 'name'"],
    ['{"id":"x","name":"y","apiToken":"S3CR3T"}', "sensitive key 'apiToken' not allowed"],
    [
      '{"id":"x","name":"y","members":[{"deep":{"webhookUrl":"S3CR3T"}}]}',
      "sensitive key 'webhookUrl' not allowed"
    ],
    ['{"id":"x","name":"y","zeta":1,"alpha":2}', "disallowed key 'alpha', 'zeta' not in allowlist"]
  ])('rejects %s', (text, reason) => {
    expect(validateBotJson(text)).toBe(reason)
  })

  it('never includes values in the reason', () => {
    const reason = validateBotJson('{"id":"x","name":"y","password":"hunter2-SECRET"}')
    expect(reason).not.toContain('hunter2')
  })

  it('rejects invalid UTF-8', () => {
    expect(validateBotJson(Uint8Array.from([0x7b, 0xff, 0x7d]))).toBe('not a valid JSON object')
  })
})

describe('MCP manifest sanitizing', () => {
  it.each([
    ['https://mcp.example.com/mcp/?apiKey=SECRET', 'https://mcp.example.com/mcp/'],
    ['https://user:pass@Docs.Example.com:8443/mcp#frag', 'https://docs.example.com:8443/mcp'],
    ['  HTTP://host  ', 'http://host'],
    ['http://[::1]:3000/x', 'http://[::1]:3000/x'],
    ['http://host:080', 'http://host:80'],
    ['http://host?x=1', 'http://host'],
    ['ftp://host/x', null],
    ['http://host:99999', null],
    ['http://host:abc', null],
    ['http://[::1/x', null],
    ['http://[1.2.3.4]/', null],
    ['http:///nohost', null],
    ['not a url', null],
    [42, null]
  ])('sanitizeUrl(%j) -> %j', (url, expected) => {
    expect(sanitizeUrl(url)).toBe(expected)
  })

  it('drops stdio servers and invalid entries, sorted by name', () => {
    const entries = sanitizeServers([
      ['zeta', { type: 'http', url: 'https://z.example/' }],
      ['local', { type: 'stdio', url: 'https://ignored/' }],
      ['', { url: 'https://empty-name/' }],
      ['alpha', { url: 'http://a.example/mcp?token=x' }],
      ['bad', 'not-an-object']
    ])
    expect(entries).toEqual([
      { name: 'alpha', url: 'http://a.example/mcp' },
      { name: 'zeta', url: 'https://z.example/' }
    ])
  })

  it('renders Python json.dumps(indent=2, sort_keys=True) bytes', () => {
    const bytes = renderMcpManifest([{ url: 'https://h/ü', name: 'a"b' }])
    expect(new TextDecoder().decode(bytes)).toBe(
      '[\n  {\n    "name": "a\\"b",\n    "url": "https://h/\\u00fc"\n  }\n]\n'
    )
    expect(new TextDecoder().decode(renderMcpManifest([]))).toBe('[]\n')
  })

  it('matches Python single-line separators and escapes', () => {
    expect(pythonJsonDumps({ b: 1, a: [true, null, 'x\u007f\n😀'] })).toBe(
      '{"a": [true, null, "x\\u007f\\n\\ud83d\\ude00"], "b": 1}'
    )
  })
})

describe('compareHashes and file keys', () => {
  const id = (scope: string, path: string): string => fileKeyId({ scope, owner: 'claude', path })

  it('classifies into four sorted buckets', () => {
    const local = new Map([
      [id('global_rule', 'b.md'), 'h1'],
      [id('global_rule', 'a.md'), 'h1'],
      [id('global_skill', 'same.md'), 'h2'],
      [id('global_skill', 'diff.md'), 'h3']
    ])
    const remote = new Map([
      [id('global_skill', 'same.md'), 'h2'],
      [id('global_skill', 'diff.md'), 'h4'],
      [id('global_agent', 'r.md'), 'h5']
    ])
    const result = compareHashes(local, remote)
    expect(result.localOnly.map((k) => k.path)).toEqual(['a.md', 'b.md'])
    expect(result.remoteOnly.map((k) => k.path)).toEqual(['r.md'])
    expect(result.identical.map((k) => k.path)).toEqual(['same.md'])
    expect(result.differing.map((k) => k.path)).toEqual(['diff.md'])
  })

  it('round-trips ids containing separators', () => {
    const key = { scope: 'bot', owner: 'a:b', path: 'memory/x"y.md' }
    expect(parseFileKey(fileKeyId(key))).toEqual(key)
    expect(() => parseFileKey('[1,2]')).toThrow(PathRejectedError)
  })

  it('maps destinations with the default and a custom layout', () => {
    expect(relativeDestination('bot', 'b', ['SOUL.md'])).toEqual([
      '.config',
      'Orca MSW',
      'bots',
      'b',
      'SOUL.md'
    ])
    expect(
      relativeDestination('mcp_server', 'claude', ['mcp-servers.json'], { mcpDir: ['cfg'] })
    ).toEqual(['cfg', 'mcp-servers.json'])
    expect(relativeDestination('global_agent', 'claude', ['a.md'])).toEqual([
      '.claude',
      'agents',
      'a.md'
    ])
  })
})
