// The self-managed "Orca MSW" build: one switch (ORCA_MSW_BUILD=1) that every build-time consumer reads,
// so the official build path stays untouched and upstream merges conflict as little as possible.
//
// An MSW build:
// - has its own appId, productName and therefore install folder, uninstall entry and userData, so it never
//   overwrites or shares data with an official Orca;
// - follows its own public releases-only repo for updates instead of stablyai/orca;
// - is unsigned, so it omits the SignPath publisherName that electron-updater would verify.

const MSW_APP_ID = 'com.stablyai.orca.msw'
const MSW_PRODUCT_NAME = 'Orca MSW'
// Package metadata name: Electron derives app.getName() (and so %APPDATA% / ~/.config userData) from productName,
// electron-builder derives updaterCacheDirName (orca-msw-updater) from this name, and Linux uses it for the
// executable, .desktop entry, deb package name and AppArmor profile.
const MSW_PACKAGE_NAME = 'orca-msw'
const MSW_LINUX_EXECUTABLE_NAME = MSW_PACKAGE_NAME
const MSW_DESKTOP_NAME = `${MSW_LINUX_EXECUTABLE_NAME}.desktop`
const MSW_LINUX_DEB_PACKAGE_NAME = MSW_PACKAGE_NAME
const MSW_LINUX_APPIMAGE_ARTIFACT_NAME = 'orca-msw-linux.${ext}'
const MSW_LINUX_DEB_ARTIFACT_NAME = 'orca-msw_${version}_${arch}.${ext}'
// Public, releases-only repo (no source). ORCA_MSW_UPDATE_REPO overrides it for another fork.
const MSW_DEFAULT_UPDATE_REPO = 'nhatnam201104/suagent'
const REPO_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/

function isMswBuild(env = process.env) {
  return env.ORCA_MSW_BUILD === '1'
}

/** "owner/name" the MSW build updates from, or null for any other build. */
function mswUpdateRepo(env = process.env) {
  if (!isMswBuild(env)) {
    return null
  }
  const repo = env.ORCA_MSW_UPDATE_REPO || MSW_DEFAULT_UPDATE_REPO
  if (!REPO_PATTERN.test(repo)) {
    throw new Error(`ORCA_MSW_UPDATE_REPO must look like owner/name, got "${repo}"`)
  }
  return repo
}

/** package.json fields the MSW build overrides, or null for any other build. */
function mswPackageMetadata(env = process.env) {
  return isMswBuild(env)
    ? { name: MSW_PACKAGE_NAME, productName: MSW_PRODUCT_NAME, desktopName: MSW_DESKTOP_NAME }
    : null
}

/** electron-builder `publish` for the MSW build: public GitHub Releases, read without a token. */
function mswPublishConfig(env = process.env) {
  const repo = mswUpdateRepo(env)
  if (!repo) {
    return null
  }
  const [owner, name] = repo.split('/')
  return { provider: 'github', owner, repo: name, releaseType: 'release' }
}

module.exports = {
  MSW_APP_ID,
  MSW_PRODUCT_NAME,
  MSW_PACKAGE_NAME,
  MSW_LINUX_EXECUTABLE_NAME,
  MSW_DESKTOP_NAME,
  MSW_LINUX_DEB_PACKAGE_NAME,
  MSW_LINUX_APPIMAGE_ARTIFACT_NAME,
  MSW_LINUX_DEB_ARTIFACT_NAME,
  MSW_DEFAULT_UPDATE_REPO,
  isMswBuild,
  mswUpdateRepo,
  mswPackageMetadata,
  mswPublishConfig
}
