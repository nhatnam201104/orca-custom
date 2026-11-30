import { dirname, join } from 'node:path'
import { BUILD_LINUX_EXECUTABLE_NAME } from '../../../shared/app-lifecycle/identity/build-identity'
import { resolveAppImageGenerationOfExecutable } from '../../../shared/desktop-distribution/appimage/appimage-cache-identity'
import {
  isAppImageStableLauncherReady,
  resolveAppImageStableLauncherPath
} from './appimage-stable-launcher'

// Generation services lack $APPIMAGE; register the stable launcher so later pruning cannot break it.
export function resolveGenerationStableLauncherPath(resourcesPath: string): string | null {
  const generation = resolveAppImageGenerationOfExecutable(
    join(dirname(resourcesPath), BUILD_LINUX_EXECUTABLE_NAME)
  )
  if (!generation || !isAppImageStableLauncherReady(generation.cacheRootPath)) {
    return null
  }
  return resolveAppImageStableLauncherPath(generation.cacheRootPath)
}
