#!/usr/bin/env node
/**
 * Install the `msw-acp` shim where Orca looks for it (CONTRACT.md §1):
 * %USERPROFILE%\.msw-orca\bin\msw-acp.cmd, with absolute paths to MSW's
 * bundled node.exe and this checkout's bridge entry point.
 *
 *   node scripts/install-shim.mjs [--force]
 *
 * An existing shim that does not point at this checkout (for example a test
 * stub) is replaced only with --force; the old file is kept as .bak.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { resolveMswInstall } from '../src/msw-install.mjs'

const entry = fileURLToPath(new URL('../src/msw-acp.mjs', import.meta.url))
const binDir = join(homedir(), '.msw-orca', 'bin')
const shim = join(binDir, 'msw-acp.cmd')
const force = process.argv.includes('--force')

const install = resolveMswInstall()
if (!install.nodeExe) {
  throw new Error(`MSW Agent ${install.version} has no bundled node.exe`)
}

const body = ['@echo off', `"${install.nodeExe}" "${entry}" %*`, ''].join('\r\n')

if (existsSync(shim)) {
  const current = readFileSync(shim, 'utf8')
  if (current === body) {
    console.log(`Already installed: ${shim}`)
    process.exit(0)
  }
  if (!current.includes(entry) && !force) {
    console.error(
      `${shim} exists and points elsewhere (a test stub?). Re-run with --force to replace it (kept as .bak).`
    )
    process.exit(1)
  }
  copyFileSync(shim, `${shim}.bak`)
}
mkdirSync(binDir, { recursive: true })
writeFileSync(shim, body, 'utf8')
console.log(`Installed ${shim}\n  -> ${entry}\n  node: ${install.nodeExe}`)
