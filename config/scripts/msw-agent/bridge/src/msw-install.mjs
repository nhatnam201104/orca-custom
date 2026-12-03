/**
 * Locate an installed MSW Agent desktop app and derive everything needed to
 * run its engine headless (without opening the Electron window).
 */
import { existsSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export const MSW_STATE_DIRNAME = '.msw-agent-v2'
export const BRIDGE_STATE_DIRNAME = 'msw-orca'
/** Oldest MSW Agent the bridge is tested with; an older install only produces a warning. */
export const MIN_MSW_VERSION = '2.0.63'

// python-runtime/manifest.json is deliberately not required: the Linux package ships no
// bundled Python (the engine then runs Python through the bundled uv, see pythonRuntimeDir).
const REQUIRED_FILES = Object.freeze([
  Object.freeze(['app', 'scripts', 'dev-with-automation.mjs']),
  Object.freeze(['app', 'scripts', 'msw-gateway.mjs']),
  Object.freeze(['app', 'lib', 'engine-ports.mjs'])
])
/** Files (relative to `resources/`) an install must have for the bridge to run its engine. */
export const requiredInstallFiles = () => REQUIRED_FILES.map((parts) => parts.join('/'))
const PYTHON_MANIFEST = ['python-runtime', 'manifest.json']

/** Candidate `resources` directories of an MSW Agent install, most specific first. */
export function candidateResourceDirs({
  env = process.env,
  platform = process.platform,
  home = homedir()
} = {}) {
  const candidates = []
  if (env.MSW_AGENT_RESOURCES) {
    candidates.push(env.MSW_AGENT_RESOURCES)
  }
  if (platform === 'win32') {
    const localAppData = env.LOCALAPPDATA || join(home, 'AppData', 'Local')
    candidates.push(join(localAppData, 'Programs', 'MSW Agent', 'resources'))
  } else if (platform === 'darwin') {
    candidates.push('/Applications/MSW Agent.app/Contents/Resources')
    candidates.push(join(home, 'Applications', 'MSW Agent.app', 'Contents', 'Resources'))
  } else {
    candidates.push('/opt/MSW Agent/resources', '/usr/lib/msw-agent/resources')
  }
  return candidates
}

/** First arch-tagged or flat runtime dir (`bin`, `node`) that exists, else null. */
function bundledRuntimeDir(resourcesDir, baseName, arch, exists) {
  for (const name of [`${baseName}-${arch}`, baseName]) {
    const dir = join(resourcesDir, name)
    if (exists(dir)) {
      return dir
    }
  }
  return null
}

function readAppVersion(appDir, readText) {
  try {
    const pkg = JSON.parse(readText(join(appDir, 'package.json')))
    return typeof pkg.version === 'string' ? pkg.version : 'unknown'
  } catch {
    return 'unknown'
  }
}

/** Numeric [major, minor, patch] of a semver-ish string, or null when it has none. */
function parseVersion(text) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)/.exec(String(text).trim())
  return match ? match.slice(1).map(Number) : null
}

/** True/false when `version` is below `minimum`; null when either cannot be parsed. */
export function isVersionBelow(version, minimum = MIN_MSW_VERSION) {
  const have = parseVersion(version)
  const want = parseVersion(minimum)
  if (!have || !want) {
    return null
  }
  for (let i = 0; i < 3; i += 1) {
    if (have[i] !== want[i]) {
      return have[i] < want[i]
    }
  }
  return false
}

/** Warning text for an MSW Agent older than MIN_MSW_VERSION, else null. Never fatal. */
export function mswVersionWarning(version) {
  return isVersionBelow(version) === true
    ? `MSW Agent ${version} is older than ${MIN_MSW_VERSION}, the oldest version this bridge is tested with. Update MSW Agent if the engine misbehaves.`
    : null
}

/**
 * Read python-runtime/manifest.json into { platform, pythonRelativePath }; both are
 * null when the file cannot be read (the runtime dir is still used, as before).
 */
function readPythonManifest(file, readText) {
  try {
    const manifest = JSON.parse(readText(file))
    return {
      platform: typeof manifest.platform === 'string' ? manifest.platform : null,
      pythonRelativePath:
        typeof manifest.pythonRelativePath === 'string' ? manifest.pythonRelativePath : null
    }
  } catch {
    return { platform: null, pythonRelativePath: null }
  }
}

/** Program that opens the MSW Agent desktop app of `install` (for `msw-acp login`). */
export function mswAppLauncher(install, { platform = process.platform, exists = existsSync } = {}) {
  const root = join(install.resourcesDir, '..')
  if (platform === 'win32') {
    return { command: join(root, 'MSW Agent.exe'), args: [] }
  }
  if (platform === 'darwin') {
    // resourcesDir is <app>.app/Contents/Resources
    return { command: 'open', args: ['-a', join(root, '..')] }
  }
  // Linux deb: "/opt/MSW Agent/msw-agent" is an sh wrapper that adds --no-sandbox; /usr/bin/msw-agent links to it.
  const wrapper = join(root, 'msw-agent')
  return { command: exists(wrapper) ? wrapper : 'msw-agent', args: [] }
}

/**
 * Resolve the MSW Agent install. Throws an Error with a user-facing message
 * when no usable install is found. `warnings` lists non-fatal problems.
 */
export function resolveMswInstall({
  env = process.env,
  platform = process.platform,
  arch = process.arch,
  home = homedir(),
  exists = existsSync,
  readText = (file) => readFileSync(file, 'utf8')
} = {}) {
  const tried = []
  for (const resourcesDir of candidateResourceDirs({ env, platform, home })) {
    tried.push(resourcesDir)
    if (!exists(resourcesDir)) {
      continue
    }
    const missing = REQUIRED_FILES.map((parts) => join(resourcesDir, ...parts)).filter(
      (p) => !exists(p)
    )
    if (missing.length > 0) {
      throw new Error(
        `MSW Agent install at ${resourcesDir} is incomplete or incompatible (missing: ${missing.join(', ')}).`
      )
    }
    const appDir = join(resourcesDir, 'app')
    const warnings = []
    const manifestFile = join(resourcesDir, ...PYTHON_MANIFEST)
    const hasPythonRuntime = exists(manifestFile)
    const python = hasPythonRuntime
      ? readPythonManifest(manifestFile, readText)
      : { platform: null, pythonRelativePath: null }
    if (python.platform && python.platform !== platform) {
      warnings.push(
        `The bundled Python runtime is for ${python.platform}, but this is ${platform}; the engine may fail to start.`
      )
    }
    const version = readAppVersion(appDir, readText)
    const versionWarning = mswVersionWarning(version)
    if (versionWarning) {
      warnings.push(versionWarning)
    }
    const nodeDir = bundledRuntimeDir(resourcesDir, 'node', arch, exists)
    const nodeExe = nodeDir
      ? join(nodeDir, platform === 'win32' ? 'node.exe' : join('bin', 'node'))
      : null
    return Object.freeze({
      resourcesDir,
      appDir,
      scriptsDir: join(appDir, 'scripts'),
      libDir: join(appDir, 'lib'),
      buildDir: join(appDir, 'build'),
      // null when the package bundles no Python (Linux): the engine then runs Python through the
      // bundled uv, which downloads it on the first start.
      pythonRuntimeDir: hasPythonRuntime ? join(resourcesDir, 'python-runtime') : null,
      pythonPlatform: python.platform,
      pythonRelativePath: python.pythonRelativePath,
      binDir: bundledRuntimeDir(resourcesDir, 'bin', arch, exists),
      nodeDir,
      nodeExe: nodeExe && exists(nodeExe) ? nodeExe : null,
      // Folder holding the node executable: node/ on Windows, node/bin/ on Linux and macOS.
      nodeBinDir: nodeDir && platform !== 'win32' ? join(nodeDir, 'bin') : nodeDir,
      version,
      warnings: Object.freeze(warnings)
    })
  }
  throw new Error(
    `MSW Agent is not installed (looked in: ${tried.join('; ')}). Install the MSW Agent desktop app first.`
  )
}

/**
 * Environment for the headless engine: bundled uv/node first on PATH, MSW's
 * bundled Python when there is one, services detached so they outlive the
 * launcher. Returns a new object.
 */
export function buildEngineEnv(
  install,
  baseEnv = process.env,
  { platform = process.platform } = {}
) {
  const pathKey = Object.keys(baseEnv).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH'
  const pathDelimiter = platform === 'win32' ? ';' : ':'
  const current = String(baseEnv[pathKey] ?? '')
    .split(pathDelimiter)
    .filter(Boolean)
  const norm = (dir) => (platform === 'win32' ? dir.toLowerCase() : dir)
  const present = new Set(current.map(norm))
  // Idempotent: the manager and the supervisor both apply this env.
  const prepend = [install.binDir, install.nodeBinDir ?? install.nodeDir].filter(
    (dir) => dir && !present.has(norm(dir))
  )
  // PORT would move the shared 28080 hub; ORCA_* vars belong to the chat that happened to start
  // the shared engine (ORCA_PROVIDER_TREE would tag-kill it; session/bot ids would leak across chats).
  const rest = Object.fromEntries(
    Object.entries(baseEnv).filter(([key]) => key !== 'PORT' && !key.startsWith('ORCA_'))
  )
  // Without a bundled runtime (Linux) MSW_PYTHON_RUNTIME stays unset so MSW falls back to uv.
  const pythonRuntime = baseEnv.MSW_PYTHON_RUNTIME || install.pythonRuntimeDir
  return {
    ...rest,
    [pathKey]: [...prepend, ...current].join(pathDelimiter),
    ...(pythonRuntime ? { MSW_PYTHON_RUNTIME: pythonRuntime } : {}),
    MSW_STACK_DETACHED: '1',
    OPENHANDS_SUPPRESS_BANNER: '1'
  }
}

export function mswStateDir(home = homedir()) {
  return join(home, MSW_STATE_DIRNAME)
}

export function bridgeStateDir(home = homedir()) {
  return join(mswStateDir(home), BRIDGE_STATE_DIRNAME)
}

/** True when the user has signed in to MSW once (token present). Never returns the token. */
export function hasLoginToken({ env = process.env, home = homedir() } = {}) {
  if (env.MSW_AGENT_TOKEN && env.MSW_AGENT_TOKEN.trim()) {
    return true
  }
  const file = join(mswStateDir(home), 'msw-token.txt')
  try {
    return statSync(file).size > 0 && readFileSync(file, 'utf8').trim().length > 0
  } catch {
    return false
  }
}
