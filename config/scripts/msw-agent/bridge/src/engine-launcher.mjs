/**
 * Intermediate launcher (the "double fork"): spawns the engine supervisor
 * detached, prints its pid as JSON on stdout, and exits at once.
 *
 * Why: Orca stops an ACP agent with `taskkill /pid <bridge> /t /f` on Windows,
 * which walks the live process tree by parent pid and would kill a supervisor
 * that is a direct child of the bridge, taking the shared engine down with one
 * closed chat. Once this launcher exits, the supervisor's parent is gone and no
 * tree kill aimed at the bridge can reach it. On POSIX `detached: true` also
 * puts the supervisor in its own session (setsid), so a signal sent to the
 * bridge's process group does not reach it either.
 *
 * usage: node engine-launcher.mjs <supervisor-script> <log-file>
 */
import { spawn } from 'node:child_process'
import { closeSync, openSync } from 'node:fs'

const [supervisorScript, logFile] = process.argv.slice(2)
if (!supervisorScript || !logFile) {
  process.stderr.write('usage: engine-launcher.mjs <supervisor-script> <log-file>\n')
  process.exit(2)
}

const fd = openSync(logFile, 'a')
const child = spawn(process.execPath, [supervisorScript], {
  detached: true,
  windowsHide: true,
  stdio: ['ignore', fd, fd],
  env: process.env
})
closeSync(fd)
child.once('error', (err) => {
  process.stderr.write(`${err.message}\n`)
  process.exit(1)
})
child.once('spawn', () => {
  child.unref()
  process.stdout.write(`${JSON.stringify({ pid: child.pid })}\n`, () => process.exit(0))
})
