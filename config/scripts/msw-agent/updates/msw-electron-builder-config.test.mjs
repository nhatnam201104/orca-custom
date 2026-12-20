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
    expect(config.extraMetadata).toEqual({
      shortVersion: '1.4.0',
      shortVersionWindows: '1.4.0.0'
    })
    expect(config.publish).toMatchObject({ owner: 'stablyai', repo: 'orca' })
    expect(config.win.executableName).toBe('Orca')
    expect(config.win.signtoolOptions.publisherName).toEqual([
      'SignPath Foundation',
      'Lovecast Inc. d/b/a Stably AI'
    ])
    expect(config.linux.executableName).toBe('orca-ide')
    expect(config.linux.desktop.entry.StartupWMClass).toBe('orca')
    expect(config.appImage.artifactName).toBe('orca-linux.${ext}')
    expect(config.deb.packageName).toBe('orca-ide')
    expect(config.deb.artifactName).toBe('orca-ide_${version}_${arch}.${ext}')
    expect(config.deb.afterInstall).toBe('resources/linux/packaging/after-install.sh')
    expect(config.deb.afterRemove).toBe('resources/linux/packaging/after-remove.sh')
    expect(
      config.linux.extraResources.some(
        (entry) => typeof entry === 'object' && entry.to?.startsWith('msw-agent/')
      )
    ).toBe(false)
  })

  it('gives the MSW build its own app identity, metadata, Linux packaging, bundled bridge and feed, and no protocol', () => {
    const config = loadConfig({ ORCA_MSW_BUILD: '1', ORCA_LOCAL_BUILD_VERSION: '1.4.28100' })
    expect(config.appId).toBe('com.stablyai.orca.msw')
    expect(config.appId).not.toBe(OFFICIAL_APP_ID)
    expect(config.productName).toBe('Orca MSW')
    // electron-builder derives updaterCacheDirName from this name and Electron derives userData from productName.
    expect(config.extraMetadata).toEqual({
      version: '1.4.28100',
      shortVersion: '1.4.0',
      shortVersionWindows: '1.4.0.0',
      name: 'orca-msw',
      productName: 'Orca MSW',
      desktopName: 'orca-msw.desktop'
    })
    expect(config.protocols).toBeUndefined()
    expect(config.publish).toMatchObject({ owner: 'nhatnam201104', repo: 'suagent' })
    expect(config.win.signtoolOptions.publisherName).toBeUndefined()
    expect(config.win.verifyUpdateCodeSignature).toBe(false)
    expect(config.linux.executableName).toBe('orca-msw')
    expect(config.linux.desktop.entry.StartupWMClass).toBe('orca-msw')
    expect(config.appImage.artifactName).toBe('orca-msw-linux.${ext}')
    expect(config.deb.packageName).toBe('orca-msw')
    expect(config.deb.artifactName).toBe('orca-msw_${version}_${arch}.${ext}')
    expect(config.deb.afterInstall).toBe('resources/linux/packaging/after-install-msw.sh')
    expect(config.deb.afterRemove).toBe('resources/linux/packaging/after-remove-msw.sh')
    expect(config.deb.depends).toContain('libatspi2.0-0')
    expect(config.linux.extraResources).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          from: 'config/scripts/msw-agent/install-linux.sh',
          to: 'msw-agent/install-linux.sh'
        }),
        expect.objectContaining({
          from: 'config/scripts/msw-agent/bridge',
          to: 'msw-agent/bridge'
        }),
        expect.objectContaining({
          from: 'config/scripts/msw-agent/bridge/node_modules',
          to: 'msw-agent/bridge/node_modules'
        })
      ])
    )
  })

  it('still sets the MSW package metadata when no version override is given', () => {
    const config = loadConfig({ ORCA_MSW_BUILD: '1' })
    expect(config.extraMetadata).toEqual({
      shortVersion: '1.4.0',
      shortVersionWindows: '1.4.0.0',
      name: 'orca-msw',
      productName: 'Orca MSW',
      desktopName: 'orca-msw.desktop'
    })
  })
})
