import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'

const msw = createRequire(import.meta.url)('../../../msw-build-identity.cjs')

describe('msw-build-identity', () => {
  it('is inert unless ORCA_MSW_BUILD=1', () => {
    expect(msw.isMswBuild({})).toBe(false)
    expect(msw.isMswBuild({ ORCA_MSW_BUILD: '0' })).toBe(false)
    expect(msw.mswUpdateRepo({})).toBeNull()
    expect(msw.mswPublishConfig({})).toBeNull()
  })

  it('points the MSW build at the public releases-only repo', () => {
    const env = { ORCA_MSW_BUILD: '1' }
    expect(msw.isMswBuild(env)).toBe(true)
    expect(msw.mswUpdateRepo(env)).toBe('nhatnam201104/orca-custom-releases')
    expect(msw.mswPublishConfig(env)).toEqual({
      provider: 'github',
      owner: 'nhatnam201104',
      repo: 'orca-custom-releases',
      releaseType: 'release'
    })
  })

  it('lets another fork override the repo, and rejects malformed values', () => {
    expect(msw.mswUpdateRepo({ ORCA_MSW_BUILD: '1', ORCA_MSW_UPDATE_REPO: 'me/my-releases' })).toBe(
      'me/my-releases'
    )
    expect(() => msw.mswUpdateRepo({ ORCA_MSW_BUILD: '1', ORCA_MSW_UPDATE_REPO: 'nope' })).toThrow(
      /owner\/name/
    )
  })

  it('has an app id and product name distinct from the official Orca', () => {
    expect(msw.MSW_APP_ID).not.toBe('com.stablyai.orca')
    expect(msw.MSW_PRODUCT_NAME).not.toBe('Orca')
  })
})
