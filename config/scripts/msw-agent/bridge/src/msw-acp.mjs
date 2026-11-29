#!/usr/bin/env node
/**
 * msw-acp — MSW Agent as an ACP agent for Orca (see docs/CONTRACT.md).
 *
 *   msw-acp acp         serve ACP over stdio
 *   msw-acp --version   print "msw-acp <semver>"
 *   msw-acp login       open MSW Agent so the user can sign in (no-op when signed in)
 */
import { readFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { hasLoginToken, resolveMswInstall } from './msw-install.mjs'

const VERSION = JSON.parse(
  readFileSync(fileURLToPath(new URL('../package.json', import.meta.url)), 'utf8')
).version

function login() {
  if (hasLoginToken()) {
    console.log('Already signed in to MSW Agent.')
    return 0
  }
  const install = resolveMswInstall()
  const exe = join(install.resourcesDir, '..', 'MSW Agent.exe')
  return new Promise((resolve) => {
    const child = spawn(exe, [], { detached: true, stdio: 'ignore', windowsHide: false })
    child.once('error', (err) => {
      process.stderr.write(`Could not open MSW Agent (${exe}): ${err.message}\n`)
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
