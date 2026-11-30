// ORCA_MSW_BUILD is substituted by electron-vite for the self-managed "Orca MSW" installer only
// (ORCA_MSW_BUILD=1, config/msw-build-identity.cjs). Declared and read in one place; the typeof guard keeps
// tests and bundles without the define, such as the CLI, on the official identity.
declare const ORCA_MSW_BUILD: boolean | undefined

export const IS_MSW_BUILD: boolean = typeof ORCA_MSW_BUILD === 'boolean' && ORCA_MSW_BUILD

/** Keep in sync with MSW_PRODUCT_NAME, MSW_APP_ID and MSW_PACKAGE_NAME in config/msw-build-identity.cjs. */
const MSW_PRODUCT_NAME = 'Orca MSW'
const MSW_APP_USER_MODEL_ID = 'com.stablyai.orca.msw'
const MSW_PACKAGE_NAME = 'orca-msw'

export const BUILD_APP_NAME: string = IS_MSW_BUILD ? MSW_PRODUCT_NAME : 'Orca'
export const BUILD_APP_USER_MODEL_ID: string = IS_MSW_BUILD
  ? MSW_APP_USER_MODEL_ID
  : 'com.stablyai.orca'
export const BUILD_LINUX_EXECUTABLE_NAME: string = IS_MSW_BUILD ? MSW_PACKAGE_NAME : 'orca-ide'
export const BUILD_LINUX_PACKAGE_NAME: string = IS_MSW_BUILD ? MSW_PACKAGE_NAME : 'orca-ide'
export const BUILD_LINUX_APPIMAGE_CACHE_NAMESPACE: string = IS_MSW_BUILD ? MSW_PACKAGE_NAME : 'orca'

/**
 * Per-user folder name under %APPDATA% / %LOCALAPPDATA% (and the macOS/Linux equivalents). The official build keeps
 * the name its call site always used; the MSW build always gets its own, so it never reads or writes an official
 * Orca's data.
 */
export function buildFolderName(officialName: string): string {
  return IS_MSW_BUILD ? MSW_PRODUCT_NAME : officialName
}
