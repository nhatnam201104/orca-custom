import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

async function loadIdentity() {
  vi.resetModules()
  return import('./build-identity')
}

describe('build identity (ORCA_MSW_BUILD)', () => {
  beforeEach(() => {
    vi.resetModules()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('is the official identity when the constant is not defined', async () => {
    const identity = await loadIdentity()
    expect(identity.IS_MSW_BUILD).toBe(false)
    expect(identity.BUILD_APP_NAME).toBe('Orca')
    expect(identity.BUILD_APP_USER_MODEL_ID).toBe('com.stablyai.orca')
    expect(identity.BUILD_LINUX_EXECUTABLE_NAME).toBe('orca-ide')
    expect(identity.BUILD_LINUX_PACKAGE_NAME).toBe('orca-ide')
    expect(identity.BUILD_LINUX_APPIMAGE_CACHE_NAMESPACE).toBe('orca')
    expect(identity.buildFolderName('orca')).toBe('orca')
    expect(identity.buildFolderName('Orca')).toBe('Orca')
  })

  it('is the official identity when the constant is false', async () => {
    vi.stubGlobal('ORCA_MSW_BUILD', false)
    const identity = await loadIdentity()
    expect(identity.IS_MSW_BUILD).toBe(false)
    expect(identity.BUILD_APP_NAME).toBe('Orca')
    expect(identity.BUILD_LINUX_EXECUTABLE_NAME).toBe('orca-ide')
  })

  it('gives the MSW build its own name, AUMID, Linux identity and per-user folder', async () => {
    vi.stubGlobal('ORCA_MSW_BUILD', true)
    const identity = await loadIdentity()
    expect(identity.IS_MSW_BUILD).toBe(true)
    expect(identity.BUILD_APP_NAME).toBe('Orca MSW')
    expect(identity.BUILD_APP_USER_MODEL_ID).toBe('com.stablyai.orca.msw')
    expect(identity.BUILD_LINUX_EXECUTABLE_NAME).toBe('orca-msw')
    expect(identity.BUILD_LINUX_PACKAGE_NAME).toBe('orca-msw')
    expect(identity.BUILD_LINUX_APPIMAGE_CACHE_NAMESPACE).toBe('orca-msw')
    expect(identity.buildFolderName('orca')).toBe('Orca MSW')
    expect(identity.buildFolderName('Orca')).toBe('Orca MSW')
  })

  it('names the packaged app and its AUMID after the build', async () => {
    const official = await import('../../../main/startup/profile-startup/dev-instance-identity')
    expect(official.getDevInstanceIdentity(false)).toMatchObject({
      appName: 'Orca',
      appUserModelId: 'com.stablyai.orca'
    })

    vi.stubGlobal('ORCA_MSW_BUILD', true)
    vi.resetModules()
    const msw = await import('../../../main/startup/profile-startup/dev-instance-identity')
    expect(msw.getDevInstanceIdentity(false)).toMatchObject({
      name: 'Orca MSW',
      appName: 'Orca MSW',
      appUserModelId: 'com.stablyai.orca.msw'
    })
  })

  it('registers orca:// only in the official build', async () => {
    const app = {
      isPackaged: true,
      isDefaultProtocolClient: vi.fn(() => false),
      setAsDefaultProtocolClient: vi.fn(() => true)
    }
    const options = { platform: 'win32' as const, desktopLaunch: true }

    const official = await import('../../../main/startup/open-routing/orca-protocol-registration')
    expect(official.registerOrcaProtocolClient(app, options)).toBe(true)
    expect(app.setAsDefaultProtocolClient).toHaveBeenCalledWith('orca')

    app.setAsDefaultProtocolClient.mockClear()
    vi.stubGlobal('ORCA_MSW_BUILD', true)
    vi.resetModules()
    const msw = await import('../../../main/startup/open-routing/orca-protocol-registration')
    expect(msw.registerOrcaProtocolClient(app, options)).toBe(false)
    expect(app.setAsDefaultProtocolClient).not.toHaveBeenCalled()
  })
})
