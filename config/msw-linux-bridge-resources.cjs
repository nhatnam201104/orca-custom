// Bundled MSW Agent bridge resources for Linux ORCA_MSW_BUILD=1 packages so end users need no repo clone.
// Ships install-linux.sh next to bridge/ (including production node_modules) under resources/msw-agent/.
const { chmodSync, existsSync } = require('node:fs')
const { join, resolve } = require('node:path')
const { isMswBuild } = require('./msw-build-identity.cjs')

const MSW_AGENT_SOURCE_DIR = 'config/scripts/msw-agent'
const MSW_AGENT_RESOURCE_DIR = 'msw-agent'
const MSW_BRIDGE_SDK_MANIFEST_SEGMENTS = [
  'bridge',
  'node_modules',
  '@agentclientprotocol',
  'sdk',
  'package.json'
]
const MSW_EXECUTABLE_RESOURCE_PATHS = [
  ['install-linux.sh'],
  ['bridge', 'bin', 'msw-acp'],
  ['bridge', 'bin', 'msw-engine'],
  ['bridge', 'bin', 'msw-node.sh']
]

function createMswLinuxBridgeExtraResources(env = process.env) {
  if (!isMswBuild(env)) {
    return []
  }
  return [
    {
      from: `${MSW_AGENT_SOURCE_DIR}/install-linux.sh`,
      to: `${MSW_AGENT_RESOURCE_DIR}/install-linux.sh`
    },
    {
      from: `${MSW_AGENT_SOURCE_DIR}/bridge`,
      to: `${MSW_AGENT_RESOURCE_DIR}/bridge`,
      filter: [
        'package.json',
        'package-lock.json',
        'README.md',
        'src/**',
        'bin/**',
        '!bin/*.cmd',
        'scripts/**',
        'docs/**'
      ]
    },
    // Why a second entry: electron-builder's copy filter always drops a source's root node_modules.
    {
      from: `${MSW_AGENT_SOURCE_DIR}/bridge/node_modules`,
      to: `${MSW_AGENT_RESOURCE_DIR}/bridge/node_modules`
    }
  ]
}

function assertMswLinuxBridgeReady(projectDir = resolve(__dirname, '..')) {
  const sourceRoot = join(projectDir, MSW_AGENT_SOURCE_DIR)
  const requiredFiles = [
    ...MSW_EXECUTABLE_RESOURCE_PATHS,
    ['bridge', 'package.json'],
    ['bridge', 'src', 'msw-acp.mjs'],
    MSW_BRIDGE_SDK_MANIFEST_SEGMENTS
  ]
  const missing = requiredFiles
    .map((segments) => join(sourceRoot, ...segments))
    .filter((filePath) => !existsSync(filePath))
  if (missing.length > 0) {
    throw new Error(
      `[msw-linux-bridge] Missing bridge files before packaging:\n  ${missing.join('\n  ')}\n` +
        'Run `npm ci --omit=dev` in config/scripts/msw-agent/bridge before packaging Linux.'
    )
  }
}

function finalizePackagedMswLinuxBridge(resourcesDir) {
  const packagedRoot = join(resourcesDir, MSW_AGENT_RESOURCE_DIR)
  const requiredFiles = [
    ...MSW_EXECUTABLE_RESOURCE_PATHS,
    ['bridge', 'package.json'],
    ['bridge', 'src', 'msw-acp.mjs'],
    MSW_BRIDGE_SDK_MANIFEST_SEGMENTS
  ]
  const missing = requiredFiles
    .map((segments) => join(packagedRoot, ...segments))
    .filter((filePath) => !existsSync(filePath))
  if (missing.length > 0) {
    throw new Error(
      `[msw-linux-bridge] Missing packaged bridge files in ${packagedRoot}:\n  ${missing.join('\n  ')}`
    )
  }
  for (const segments of MSW_EXECUTABLE_RESOURCE_PATHS) {
    chmodSync(join(packagedRoot, ...segments), 0o755)
  }
}

module.exports = {
  MSW_AGENT_RESOURCE_DIR,
  createMswLinuxBridgeExtraResources,
  assertMswLinuxBridgeReady,
  finalizePackagedMswLinuxBridge
}
