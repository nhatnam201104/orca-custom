import { createRequire } from 'node:module'
import { afterEach, describe, expect, it, vi } from 'vitest'

const require = createRequire(import.meta.url)
const CONFIG_PATH = require.resolve('../../../electron-builder.config.cjs')
const OFFICIAL_APP_ID = 'com.stablyai.orca'

function loadConfig(env) {
  for (const key of ['ORCA_MSW_BUILD', 'ORCA_LOCAL_BUILD_VERSION', 'ORCA_MSW_UPDATE_REPO']) {
    vi.stubEnv(key, env[key])
  }
  delete require.cache[CONFIG_PATH]
  return require(CONFIG_PATH)
}

describe('electron-builder config identity switch', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    delete require.cache[CONFIG_PATH]
  })

  it('keeps the official identity when the switch is off', () => {
    const config = loadConfig({})
    expect(config.appId).toBe(OFFICIAL_APP_ID)
    expect(config.productName).toBe('Orca')
    expect(config.protocols).toEqual([{ name: 'Orca', schemes: ['orca'] }])
    expect(config.extraMetadata).toBeUndefined()
    expect(config.publish).toMatchObject({ owner: 'stablyai', repo: 'orca' })
    expect(config.win.executableName).toBe('Orca')
    expect(config.win.signtoolOptions.publisherName).toBe('SignPath Foundation')
  })

  it('gives the MSW build its own app identity, metadata and feed, and no protocol', () => {
    const config = loadConfig({ ORCA_MSW_BUILD: '1', ORCA_LOCAL_BUILD_VERSION: '1.4.28100' })
    expect(config.appId).toBe('com.stablyai.orca.msw')
    expect(config.appId).not.toBe(OFFICIAL_APP_ID)
    expect(config.productName).toBe('Orca MSW')
    // electron-builder derives updaterCacheDirName from this name and Electron derives userData from productName.
    expect(config.extraMetadata).toEqual({
      version: '1.4.28100',
      name: 'orca-msw',
      productName: 'Orca MSW'
    })
    expect(config.protocols).toBeUndefined()
    expect(config.publish).toMatchObject({ owner: 'nhatnam201104', repo: 'orca-custom-releases' })
    expect(config.win.signtoolOptions.publisherName).toBeUndefined()
    expect(config.win.verifyUpdateCodeSignature).toBe(false)
  })

  it('still sets the MSW package metadata when no version override is given', () => {
    const config = loadConfig({ ORCA_MSW_BUILD: '1' })
    expect(config.extraMetadata).toEqual({ name: 'orca-msw', productName: 'Orca MSW' })
  })
})
