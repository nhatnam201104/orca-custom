#!/usr/bin/env node
/**
 * Run-only setup for the MSW Agent bridge. Needs nothing but MSW Agent itself:
 * it runs on MSW's bundled Node.js (Linux without one: a Node.js >= 20.11 on PATH)
 * and installs the one pure-JS dependency with MSW's bundled npm (else npm on PATH).
 *
 *   node scripts/setup-bridge.mjs [--tests] [--skip-login-check]
 *
 * 1. checks that MSW Agent is installed and signed in (token existence only;
 *    --skip-login-check turns "not signed in" into a warning);
 * 2. installs the bridge dependency with `npm ci` (skipped when already exact);
 * 3. installs the msw-acp shim into ~/.msw-orca/bin (%USERPROFILE%\.msw-orca\bin on Windows),
 *    pointing at this clone (replacing a shim that points elsewhere; the old one is kept as .bak);
 * 4. self-checks `msw-acp --version` and `msw-engine status` (and, with
 *    --tests, the bridge unit tests).
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { hasLoginToken, resolveMswInstall } from '../src/msw-install.mjs'
import { shimDir, shimsFor } from '../src/shim.mjs'

const bridgeDir = join(import.meta.dirname, '..')
const runTests = process.argv.includes('--tests')
// install-linux.sh runs before the user has signed in; the shim does not need a token.
const skipLoginCheck = process.argv.includes('--skip-login-check')
const isWindows = process.platform === 'win32'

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

/** MSW's bundled Node.js; on Linux a missing one falls back to the Node.js running this script. */
const nodeFor = (install) => install.nodeExe ?? (isWindows ? null : process.execPath)

function checkMsw() {
  step('Checking MSW Agent')
  let install
  try {
    install = resolveMswInstall()
  } catch (error) {
    fail(`${error.message}\nInstall the MSW Agent desktop app, sign in once, then run this again.`)
  }
  if (!nodeFor(install)) {
    fail(`MSW Agent ${install.version} has no bundled node.exe.`)
  }
  console.log(`MSW Agent ${install.version} at ${install.resourcesDir}`)
  for (const warning of install.warnings) {
    console.warn(`Warning: ${warning}`)
  }
  if (!hasLoginToken()) {
    if (!skipLoginCheck) {
      fail(
        'Not signed in to MSW Agent (no token in ~/.msw-agent-v2). Open the MSW Agent app, sign in once, then run this again.'
      )
    }
    console.warn('Warning: not signed in to MSW Agent yet. Sign in once before you chat from Orca.')
  } else {
    console.log('Signed in: token present.')
  }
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

/** MSW's bundled npm CLI (Windows: node/node_modules, Linux: node/lib/node_modules), else null. */
function bundledNpmCli(install) {
  if (!install.nodeDir) {
    return null
  }
  return (
    [
      join(install.nodeDir, 'node_modules', 'npm', 'bin', 'npm-cli.js'),
      join(install.nodeDir, 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js')
    ].find((file) => existsSync(file)) ?? null
  )
}

function installDependencies(install) {
  step('Installing bridge dependencies')
  if (installedSdkVersion() === wantedSdkVersion()) {
    console.log(`@agentclientprotocol/sdk ${wantedSdkVersion()} already installed.`)
    return
  }
  const ciArgs = ['ci', '--omit=dev', '--no-audit', '--no-fund']
  const npmCli = bundledNpmCli(install)
  let code
  if (npmCli) {
    code = run(nodeFor(install), [npmCli, ...ciArgs])
  } else if (!isWindows) {
    console.log("MSW Agent's bundled npm was not found; using npm from PATH.")
    code = run('npm', ciArgs)
  } else {
    fail("MSW Agent's bundled npm was not found (looked under node\\node_modules\\npm).")
  }
  if (code !== 0) {
    fail('npm ci failed. Check your network or proxy settings and try again.')
  }
}

function installShim(install) {
  step('Installing the msw-acp shim')
  const code = run(nodeFor(install), [join(bridgeDir, 'scripts', 'install-shim.mjs'), '--force'])
  if (code !== 0) {
    fail('Installing the shim failed.')
  }
}

function selfCheck(install) {
  step('Self-check')
  const [acpShim] = shimsFor({ nodeExe: nodeFor(install), bridgeDir })
  const shim = join(shimDir(), acpShim.fileName)
  // Windows runs the .cmd through a shell; POSIX executes the sh shim directly.
  const runProgram = (program, arg) =>
    isWindows ? run(`"${program}" ${arg}`, [], { shell: true }) : run(program, [arg])
  console.log('> msw-acp --version')
  if (runProgram(shim, '--version') !== 0) {
    fail('msw-acp --version failed.')
  }
  console.log('> msw-engine status')
  const engine = join(bridgeDir, 'bin', isWindows ? 'msw-engine.cmd' : 'msw-engine')
  if (runProgram(engine, 'status') !== 0) {
    fail('msw-engine status failed (see the output above).')
  }
  if (runTests) {
    console.log('> bridge unit tests')
    const testFiles = ['acp', 'engine', 'linux'].map((name) => `test/${name}.node-test.mjs`)
    if (run(nodeFor(install), ['--test', ...testFiles]) !== 0) {
      fail('Bridge unit tests failed.')
    }
  }
}

const install = checkMsw()
installDependencies(install)
installShim(install)
selfCheck(install)
console.log('\nBridge setup complete. Open Orca and choose MSW Agent.')
