#!/usr/bin/env node
/**
 * msw-acp — MSW Agent as an ACP agent for Orca (see docs/CONTRACT.md).
 *
 *   msw-acp acp         serve ACP over stdio
 *   msw-acp --version   print "msw-acp <semver>" (MSW Agent version and warnings go to stderr)
 *   msw-acp login       open MSW Agent so the user can sign in (no-op when signed in)
 */
import { readFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { hasLoginToken, mswAppLauncher, resolveMswInstall } from './msw-install.mjs'

const VERSION = JSON.parse(
  readFileSync(fileURLToPath(new URL('../package.json', import.meta.url)), 'utf8')
).version

/** MSW Agent install facts for `--version`, as stderr lines. Never throws: stdout stays the contract. */
function installDiagnostics() {
  try {
    const install = resolveMswInstall()
    return [
      `MSW Agent ${install.version} at ${install.resourcesDir}`,
      ...install.warnings.map((warning) => `warning: ${warning}`)
    ]
  } catch (err) {
    return [`warning: ${err.message}`]
  }
}

function hasDisplay(env = process.env, platform = process.platform) {
  return platform !== 'linux' || Boolean(env.DISPLAY || env.WAYLAND_DISPLAY)
}

function login() {
  if (hasLoginToken()) {
    console.log('Already signed in to MSW Agent.')
    return 0
  }
  if (!hasDisplay()) {
    process.stderr.write(
      'No graphical display (DISPLAY/WAYLAND_DISPLAY is not set), so MSW Agent cannot be opened here. Sign in from a desktop session.\n'
    )
    return 1
  }
  const { command, args } = mswAppLauncher(resolveMswInstall())
  return new Promise((resolve) => {
    const child = spawn(command, args, { detached: true, stdio: 'ignore', windowsHide: false })
    child.once('error', (err) => {
      process.stderr.write(`Could not open MSW Agent (${command}): ${err.message}\n`)
      resolve(1)
    })
    child.once('spawn', () => {
      child.unref()
      console.log('Opened MSW Agent. Sign in there, then retry in Orca.')
      resolve(0)
    })
  })
}

async function main([command]) {
  switch (command) {
    case '--version':
    case '-v':
      console.log(`msw-acp ${VERSION}`)
      for (const line of installDiagnostics()) {
        process.stderr.write(`${line}\n`)
      }
      return 0
    case 'login':
      return login()
    case 'acp': {
      const { serveAcp } = await import('./acp/acp-server.mjs')
      const { bridge, connection } = serveAcp({ version: VERSION })
      let stopping = null
      const stop = () => (stopping ??= bridge.shutdown().finally(() => process.exit(0)))
      process.on('SIGTERM', stop) // not delivered on Windows; stdin EOF below is the real path there
      process.on('SIGINT', stop)
      await connection.closed
      await stop() // stdin EOF: Orca closed the chat. Running turns are interrupted; the shared engine keeps running.
      return 0
    }
    default:
      process.stderr.write('usage: msw-acp <acp|--version|login>\n')
      return 2
  }
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code ?? 0),
  (err) => {
    process.stderr.write(`msw-acp: ${err?.stack ?? err}\n`)
    process.exit(1)
  }
)
