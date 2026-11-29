import { describe, expect, it } from 'vitest'
import {
  decodeVersion,
  encodeVersion,
  nextRevision,
  nextVersion,
  parseStableVersion,
  runCli
} from './msw-version.mjs'
import { isNewerTag, latestStableTag } from './upstream-tags.mjs'

describe('msw-version', () => {
  it('encodes the upstream patch times 100 plus the MSW revision', () => {
    expect(encodeVersion('v1.4.281')).toBe('1.4.28100')
    expect(encodeVersion('1.4.281', 1)).toBe('1.4.28101')
    expect(encodeVersion('v1.4.281', 99)).toBe('1.4.28199')
  })

  it('keeps every build of an upstream release below the next upstream release', () => {
    expect(encodeVersion('v1.4.281', 99) < encodeVersion('v1.4.282', 0)).toBe(true)
    const patch = (version) => parseStableVersion(version).patch
    expect(patch(encodeVersion('v1.4.282'))).toBeGreaterThan(patch(encodeVersion('v1.4.281', 99)))
  })

  it('round-trips through decode', () => {
    expect(decodeVersion('1.4.28101')).toEqual({ upstream: '1.4.281', revision: 1 })
    expect(decodeVersion(encodeVersion('v2.0.7', 42))).toEqual({ upstream: '2.0.7', revision: 42 })
  })

  it('rejects prereleases and out-of-range revisions', () => {
    expect(() => parseStableVersion('v1.4.282-rc.1')).toThrow(/stable/)
    expect(() => encodeVersion('v1.4.281', 100)).toThrow(/revision/)
    expect(() => encodeVersion('v1.4.281', -1)).toThrow(/revision/)
  })

  it('starts at revision 0 and increments past the highest existing build of the same upstream', () => {
    expect(nextRevision('v1.4.281', [])).toBe(0)
    expect(nextVersion('v1.4.281', ['v1.4.28100', 'v1.4.28101'])).toBe('1.4.28102')
    expect(nextVersion('v1.4.282', ['v1.4.28100', 'v1.4.28101'])).toBe('1.4.28200')
  })

  it('ignores release tags that are not MSW versions', () => {
    expect(nextRevision('v1.4.281', ['android-v0.0.71', 'v1.4.28101-rc.1', 'latest'])).toBe(0)
  })

  it('exposes the same logic through the CLI entry', () => {
    expect(runCli(['encode', '--upstream', 'v1.4.281', '--rev', '3'])).toBe('1.4.28103')
    expect(runCli(['next', '--upstream', 'v1.4.281', '--existing', 'v1.4.28100,v1.4.28101'])).toBe(
      '1.4.28102'
    )
    expect(runCli(['decode', '1.4.28101'])).toBe('1.4.281 rev 1')
    expect(() => runCli(['bogus'])).toThrow(/usage/)
  })
})

describe('upstream-tags', () => {
  const lsRemote = [
    'a1\trefs/tags/v1.4.99',
    'a2\trefs/tags/v1.4.281',
    'a3\trefs/tags/v1.4.281^{}',
    'a4\trefs/tags/v1.4.282',
    'a5\trefs/tags/v1.4.283-rc.1',
    'a6\trefs/tags/android-v0.0.71',
    'a7\trefs/tags/v1.4.280'
  ].join('\n')

  it('picks the newest stable tag by numeric order, not text order', () => {
    expect(latestStableTag(lsRemote)).toBe('v1.4.282')
    expect(latestStableTag('a1\trefs/tags/v1.4.99\na2\trefs/tags/v1.4.100')).toBe('v1.4.100')
  })

  it('returns null when there is no stable tag', () => {
    expect(latestStableTag('a1\trefs/tags/v1.4.283-rc.1')).toBeNull()
  })

  it('compares tags numerically', () => {
    expect(isNewerTag('v1.4.282', 'v1.4.281')).toBe(true)
    expect(isNewerTag('v1.4.281', 'v1.4.281')).toBe(false)
    expect(isNewerTag('v1.4.99', 'v1.4.100')).toBe(false)
  })
})
