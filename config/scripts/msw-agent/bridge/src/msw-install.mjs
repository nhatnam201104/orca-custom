/**
 * Locate an installed MSW Agent desktop app and derive everything needed to
 * run its engine headless (without opening the Electron window).
 */
import { existsSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'

export const MSW_STATE_DIRNAME = '.msw-agent-v2'
export const BRIDGE_STATE_DIRNAME = 'msw-orca'

const REQUIRED_FILES = [
  ['app', 'scripts', 'dev-with-automation.mjs'],
  ['app', 'scripts', 'msw-gateway.mjs'],
  ['app', 'lib', 'engine-ports.mjs'],
  ['python-runtime', 'manifest.json']
]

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

function readAppVersion(appDir) {
  try {
    const pkg = JSON.parse(readFileSync(join(appDir, 'package.json'), 'utf8'))
    return typeof pkg.version === 'string' ? pkg.version : 'unknown'
  } catch {
    return 'unknown'
  }
}

/**
 * Resolve the MSW Agent install. Throws an Error with a user-facing message
 * when no usable install is found.
 */
export function resolveMswInstall({
  env = process.env,
  platform = process.platform,
  arch = process.arch,
  home = homedir(),
  exists = existsSync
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
      pythonRuntimeDir: join(resourcesDir, 'python-runtime'),
      binDir: bundledRuntimeDir(resourcesDir, 'bin', arch, exists),
      nodeDir,
      nodeExe: nodeExe && exists(nodeExe) ? nodeExe : null,
      version: readAppVersion(appDir)
    })
  }
  throw new Error(
    `MSW Agent is not installed (looked in: ${tried.join('; ')}). Install the MSW Agent desktop app first.`
  )
}

/**
 * Environment for the headless engine: bundled Python/uv/node first on PATH,
 * services detached so they outlive the launcher. Returns a new object.
 */
export function buildEngineEnv(install, baseEnv = process.env) {
  const pathKey = Object.keys(baseEnv).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH'
  const current = String(baseEnv[pathKey] ?? '')
    .split(delimiter)
    .filter(Boolean)
  const norm = (dir) => (process.platform === 'win32' ? dir.toLowerCase() : dir)
  const present = new Set(current.map(norm))
  // Idempotent: the manager and the supervisor both apply this env.
  const prepend = [install.binDir, install.nodeDir].filter((dir) => dir && !present.has(norm(dir)))
  const { PORT: _ignoredPort, ...rest } = baseEnv // PORT would move the shared 28080 hub.
  return {
    ...rest,
    [pathKey]: [...prepend, ...current].join(delimiter),
    MSW_PYTHON_RUNTIME: baseEnv.MSW_PYTHON_RUNTIME || install.pythonRuntimeDir,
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
