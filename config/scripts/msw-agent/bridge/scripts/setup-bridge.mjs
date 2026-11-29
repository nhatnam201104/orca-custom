#!/usr/bin/env node
/**
 * Run-only setup for the MSW Agent bridge. Needs nothing but MSW Agent itself:
 * it runs on MSW's bundled node.exe and installs the one pure-JS dependency
 * with MSW's bundled npm.
 *
 *   node scripts/setup-bridge.mjs [--tests]
 *
 * 1. checks that MSW Agent is installed and signed in (token existence only);
 * 2. installs the bridge dependency with `npm ci` (skipped when already exact);
 * 3. installs the msw-acp shim into %USERPROFILE%\.msw-orca\bin, pointing at
 *    this clone (replacing a shim that points elsewhere; the old one is kept as .bak);
 * 4. self-checks `msw-acp --version` and `msw-engine status` (and, with
 *    --tests, the bridge unit tests).
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { hasLoginToken, resolveMswInstall } from '../src/msw-install.mjs'

const bridgeDir = join(import.meta.dirname, '..')
const runTests = process.argv.includes('--tests')

const step = (message) => console.log(`\n==> ${message}`)
const fail = (message) => {
  console.error(`\nERROR: ${message}`)
  process.exit(1)
}

function run(file, args, { shell = false } = {}) {
  const result = spawnSync(file, args, { cwd: bridgeDir, stdio: 'inherit', shell })
  if (result.error) {
    fail(`Could not run ${file}: ${result.error.message}`)
  }
  return result.status ?? 1
}

function checkMsw() {
  step('Checking MSW Agent')
  let install
  try {
    install = resolveMswInstall()
  } catch (error) {
    fail(`${error.message}\nInstall the MSW Agent desktop app, sign in once, then run this again.`)
  }
  if (!install.nodeExe) {
    fail(`MSW Agent ${install.version} has no bundled node.exe.`)
  }
  console.log(`MSW Agent ${install.version} at ${install.resourcesDir}`)
  if (!hasLoginToken()) {
    fail(
      'Not signed in to MSW Agent (no token in ~/.msw-agent-v2). Open the MSW Agent app, sign in once, then run this again.'
    )
  }
  console.log('Signed in: token present.')
  return install
}

function installedSdkVersion() {
  try {
    const manifest = JSON.parse(
      readFileSync(
        join(bridgeDir, 'node_modules', '@agentclientprotocol', 'sdk', 'package.json'),
        'utf8'
      )
    )
    return manifest.version
  } catch {
    return null
  }
}

function wantedSdkVersion() {
  return JSON.parse(readFileSync(join(bridgeDir, 'package.json'), 'utf8')).dependencies[
    '@agentclientprotocol/sdk'
  ]
}

function installDependencies(install) {
  step('Installing bridge dependencies')
  if (installedSdkVersion() === wantedSdkVersion()) {
    console.log(`@agentclientprotocol/sdk ${wantedSdkVersion()} already installed.`)
    return
  }
  const npmCli = join(install.nodeDir, 'node_modules', 'npm', 'bin', 'npm-cli.js')
  if (!existsSync(npmCli)) {
    fail(`MSW Agent's bundled npm was not found at ${npmCli}.`)
  }
  const code = run(install.nodeExe, [npmCli, 'ci', '--omit=dev', '--no-audit', '--no-fund'])
  if (code !== 0) {
    fail('npm ci failed. Check your network or proxy settings and try again.')
  }
}

function installShim(install) {
  step('Installing the msw-acp shim')
  const code = run(install.nodeExe, [join(bridgeDir, 'scripts', 'install-shim.mjs'), '--force'])
  if (code !== 0) {
    fail('Installing the shim failed.')
  }
}

function selfCheck(install) {
  step('Self-check')
  const shim = join(homedir(), '.msw-orca', 'bin', 'msw-acp.cmd')
  console.log('> msw-acp --version')
  if (run(`"${shim}" --version`, [], { shell: true }) !== 0) {
    fail('msw-acp --version failed.')
  }
  console.log('> msw-engine status')
  const engineCmd = join(bridgeDir, 'bin', 'msw-engine.cmd')
  if (run(`"${engineCmd}" status`, [], { shell: true }) !== 0) {
    fail('msw-engine status failed (see the output above).')
  }
  if (runTests) {
    console.log('> bridge unit tests')
    if (
      run(install.nodeExe, ['--test', 'test/acp.node-test.mjs', 'test/engine.node-test.mjs']) !== 0
    ) {
      fail('Bridge unit tests failed.')
    }
  }
}

const install = checkMsw()
installDependencies(install)
installShim(install)
selfCheck(install)
console.log('\nBridge setup complete. Open Orca and choose MSW Agent.')
