#!/usr/bin/env node
/**
 * Install the `msw-acp` shim where Orca looks for it (CONTRACT.md §1), with
 * absolute paths to MSW's bundled Node.js and this checkout's bridge entry point:
 *
 *   Windows  %USERPROFILE%\.msw-orca\bin\msw-acp.cmd
 *   Linux    ~/.msw-orca/bin/msw-acp (and msw-engine), executable sh scripts
 *
 *   node scripts/install-shim.mjs [--force]
 *
 * An existing shim that does not point at this checkout (for example a test
 * stub) is replaced only with --force; the old file is kept as .bak.
 */
import { fileURLToPath } from 'node:url'
import { resolveMswInstall } from '../src/msw-install.mjs'
import { installShims } from '../src/shim.mjs'

const bridgeDir = fileURLToPath(new URL('..', import.meta.url)).replace(/[\\/]$/, '')
const force = process.argv.includes('--force')

const install = resolveMswInstall()
// Linux can run on a system Node.js (>= 20.11) when MSW ships none; Windows cannot.
const nodeExe = install.nodeExe ?? (process.platform === 'win32' ? null : process.execPath)
if (!nodeExe) {
  throw new Error(`MSW Agent ${install.version} has no bundled node.exe`)
}

const results = installShims({ nodeExe, bridgeDir, force })
for (const { file, entry, status } of results) {
  if (status === 'unchanged') {
    console.log(`Already installed: ${file}`)
  } else if (status === 'conflict') {
    console.error(
      `${file} exists and points elsewhere (a test stub?). Re-run with --force to replace it (kept as .bak).`
    )
    process.exitCode = 1
  } else {
    console.log(`Installed ${file}\n  -> ${entry}\n  node: ${nodeExe}`)
  }
}
