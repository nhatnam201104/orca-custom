import {
  UPDATE_RELEASE_REPO,
  WINDOWS_ARM64_UPDATE_CHANNEL
} from '../../shared/updater/release-channel'
import { isWindowsArm64 } from '../windows-arm64'

type GenericUpdateFeedOptions = { provider: 'generic'; url: string; channel?: string }

/** electron-updater reads `latest.yml` on every Windows arch; native ARM64 must read its own manifest. */
export function getGenericUpdateFeedOptions(url: string): GenericUpdateFeedOptions {
  return isWindowsArm64()
    ? { provider: 'generic', url, channel: WINDOWS_ARM64_UPDATE_CHANNEL }
    : { provider: 'generic', url }
}

/** Newest release of the repo the updater follows; the MSW build substitutes its own repo. */
export function getReleaseFeedBaseUrl(): string {
  return `https://github.com/${UPDATE_RELEASE_REPO}/releases/latest/download`
}
