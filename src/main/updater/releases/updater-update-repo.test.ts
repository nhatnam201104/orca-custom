import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const MSW_REPO = 'nhatnam201104/suagent'
const requestedUrls: string[] = []

/** A HEAD request that answers with a redirect (manual) or final 200 response (follow), as GitHub's release URLs do. */
class FakeHeadRequest extends EventEmitter {
  constructor(
    private readonly redirectTarget: string,
    private readonly redirect: 'manual' | 'follow' = 'manual'
  ) {
    super()
  }

  abort(): void {}

  end(): void {
    queueMicrotask(() => {
      if (this.redirect === 'manual') {
        this.emit('redirect', 302, 'GET', this.redirectTarget)
      } else {
        this.emit('response', { statusCode: 200 })
      }
    })
  }
}

function installElectronNetFake(repo: string, tag: string): void {
  const manifest =
    'version: 1.4.28100\nfiles:\n - url: orca-windows-setup.exe\npath: orca-windows-setup.exe\n'
  const fakeFetch = async (url: string) => {
    requestedUrls.push(url)
    return { ok: true, status: 200, text: async () => manifest }
  }
  vi.doMock('electron', () => ({
    net: {
      // HEAD probes: the release page redirects (manual); installer assets redirect on win32 or return 200 (follow).
      request: ({ url, redirect = 'manual' }: { url: string; redirect?: 'manual' | 'follow' }) => {
        requestedUrls.push(url)
        return new FakeHeadRequest(
          url.endsWith('/releases/latest')
            ? `https://github.com/${repo}/releases/tag/${tag}`
            : 'https://objects.githubusercontent.com/signed',
          redirect
        )
      },
      fetch: fakeFetch
    }
  }))
  vi.doMock('../../network/http-client', () => ({
    getMainHttpClient: () => ({ fetch: fakeFetch, proxySession: () => null })
  }))
}

describe('update repo substitution', () => {
  beforeEach(() => {
    requestedUrls.length = 0
    vi.resetModules()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.doUnmock('electron')
    vi.doUnmock('../../network/http-client')
  })

  it('follows stablyai/orca when no update repo is compiled in', async () => {
    installElectronNetFake('stablyai/orca', 'v1.4.282')
    const channel = await import('../../../shared/updater/release-channel')
    const feed = await import('../updater-generic-feed-options')
    const latest = await import('./updater-latest-stable-release')

    expect(channel.UPDATE_RELEASE_REPO).toBe('stablyai/orca')
    expect(feed.getReleaseFeedBaseUrl()).toBe(
      'https://github.com/stablyai/orca/releases/latest/download'
    )
    await expect(latest.fetchLatestStableReleaseTag('1.4.281')).resolves.toEqual({
      tag: 'v1.4.282'
    })
    expect(requestedUrls[0]).toBe('https://github.com/stablyai/orca/releases/latest')
  })

  it('follows the compiled-in repo end to end for the MSW build', async () => {
    vi.stubGlobal('ORCA_UPDATE_REPO', MSW_REPO)
    installElectronNetFake(MSW_REPO, 'v1.4.28100')
    const channel = await import('../../../shared/updater/release-channel')
    const feed = await import('../updater-generic-feed-options')
    const readiness = await import('./updater-release-readiness')
    const latest = await import('./updater-latest-stable-release')

    expect(channel.UPDATE_RELEASE_REPO).toBe(MSW_REPO)
    expect(channel.getReleaseRepoForChannel('stable')).toBe(MSW_REPO)
    expect(channel.getReleaseNotesUrlForVersion('1.4.28100')).toBe(
      `https://github.com/${MSW_REPO}/releases/tag/v1.4.28100`
    )
    expect(feed.getReleaseFeedBaseUrl()).toBe(
      `https://github.com/${MSW_REPO}/releases/latest/download`
    )
    expect(readiness.getReleaseDownloadUrl('v1.4.28100')).toBe(
      `https://github.com/${MSW_REPO}/releases/download/v1.4.28100`
    )

    // The stable-release probe resolves the custom repo's /releases/latest redirect and checks its own assets.
    await expect(latest.fetchLatestStableReleaseTag('1.4.281')).resolves.toEqual({
      tag: 'v1.4.28100'
    })
    expect(requestedUrls[0]).toBe(`https://github.com/${MSW_REPO}/releases/latest`)
    expect(requestedUrls.filter((url) => url.includes('stablyai'))).toEqual([])
    expect(
      requestedUrls.some((url) =>
        url.startsWith(`https://github.com/${MSW_REPO}/releases/download/v1.4.28100/`)
      )
    ).toBe(true)
  })

  it('does not accept a latest-release redirect that points at another repo', async () => {
    vi.stubGlobal('ORCA_UPDATE_REPO', MSW_REPO)
    installElectronNetFake('stablyai/orca', 'v1.4.282')
    const latest = await import('./updater-latest-stable-release')

    await expect(latest.fetchLatestStableReleaseTag('1.4.281')).resolves.toEqual({ tag: null })
  })
})
