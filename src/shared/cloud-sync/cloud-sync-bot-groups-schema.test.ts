import { describe, expect, it } from 'vitest'
import { validateBotGroupsManifest } from './cloud-sync-bot-groups-schema'

const GROUP = {
  id: 'g-1',
  name: 'Orca',
  folder: 'group-orca',
  memberBotIds: ['b-1', 'b-2'],
  replyMode: { kind: 'bot', botId: 'b-1' }
}
const SECRET = 'sk-live-SUPERSECRET-123'

const manifest = (groups: unknown[], extra: Record<string, unknown> = {}) =>
  JSON.stringify({ version: 1, groups, ...extra })

function rejected(data: string | Uint8Array): string {
  const result = validateBotGroupsManifest(data)
  if (result.ok) {
    throw new Error('expected the manifest to be rejected')
  }
  expect(result.reason).not.toContain(SECRET)
  return result.reason
}

describe('validateBotGroupsManifest', () => {
  it('accepts clean manifests with every reply mode, as bytes or text', () => {
    const groups = [
      GROUP,
      { ...GROUP, id: 'g-2', name: 'Facegate', replyMode: { kind: 'all' } },
      { ...GROUP, id: 'g-3', name: 'Ops', replyMode: { kind: 'mentions' } }
    ]
    const bytes = new TextEncoder().encode(manifest(groups))
    const result = validateBotGroupsManifest(bytes)
    expect(result).toEqual({ ok: true, manifest: { version: 1, groups } })
    expect(validateBotGroupsManifest(manifest([])).ok).toBe(true)
  })

  it.each([
    ['sessionId', { ...GROUP, sessionId: SECRET }],
    ['formerSessionIds', { ...GROUP, formerSessionIds: [SECRET] }],
    ['threads', { ...GROUP, threads: [{ id: SECRET }] }],
    ['remoteMembers', { ...GROUP, remoteMembers: [] }],
    ['folderWorkspaceId', { ...GROUP, folderWorkspaceId: SECRET }],
    ['latest', { ...GROUP, latest: { text: SECRET } }],
    ['members', { ...GROUP, members: [{ botId: 'b-1', sessionId: SECRET }] }]
  ])('rejects a group carrying %s', (key, group) => {
    expect(rejected(manifest([group]))).toContain(key)
  })

  it.each(['token', 'api_secret', 'slackWebhook', 'Password', 'authHeader'])(
    'rejects sensitive key %s at any depth without leaking its value',
    (key) => {
      expect(rejected(manifest([GROUP], { [key]: SECRET }))).toContain('sensitive key')
      expect(rejected(manifest([{ ...GROUP, [key]: SECRET }]))).toContain('sensitive key')
      const deep = {
        ...GROUP,
        replyMode: { kind: 'bot', botId: 'b-1', nested: [{ [key]: SECRET }] }
      }
      expect(rejected(manifest([deep]))).toContain('sensitive key')
    }
  )

  it.each(['../escape', 'group/orca', '..', '.', '', 'Group-Orca', 'group orca', '/abs'])(
    'rejects unsafe folder %j',
    (folder) => {
      expect(rejected(manifest([{ ...GROUP, folder }]))).toContain('folder')
    }
  )

  it('rejects empty or duplicate members, duplicate ids, bad reply modes and versions', () => {
    expect(rejected(manifest([{ ...GROUP, memberBotIds: [] }]))).toContain('memberBotIds')
    expect(rejected(manifest([{ ...GROUP, memberBotIds: ['b-1', 'b-1'] }]))).toContain(
      'memberBotIds'
    )
    expect(rejected(manifest([GROUP, { ...GROUP, name: 'Other' }]))).toContain('groups')
    expect(rejected(manifest([{ ...GROUP, replyMode: { kind: 'bot' } }]))).toContain('replyMode')
    expect(rejected(manifest([{ ...GROUP, name: '   ' }]))).toContain('name')
    expect(rejected(JSON.stringify({ version: 2, groups: [] }))).toBe(
      'unsupported manifest version'
    )
    expect(rejected(manifest([GROUP], { extra: SECRET }))).toContain("'extra'")
  })

  it('rejects non-UTF-8, BOM-prefixed and non-object JSON', () => {
    expect(rejected(new Uint8Array([0xff, 0xfe, 0x7b]))).toBe('not valid UTF-8 JSON')
    expect(rejected(`﻿${manifest([])}`)).toBe('not valid UTF-8 JSON')
    expect(rejected(`{"version": 1, "groups": [${SECRET}]}`)).toBe('not valid UTF-8 JSON')
    expect(rejected('[]')).toBe('not a JSON object')
  })
})
