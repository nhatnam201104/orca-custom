#!/usr/bin/env node
/**
 * msw-engine — manage the headless MSW Agent engine used by the Orca bridge.
 *
 *   msw-engine status         show engine / login / ownership state (JSON)
 *   msw-engine start          attach to or start the engine, wait until healthy
 *                             (MSW_ENGINE_READY_TIMEOUT_SEC overrides the wait; the first start on
 *                             Linux downloads Python and can take several minutes)
 *   msw-engine stop [--force] stop the engine this bridge started
 *   msw-engine logs [N]       print the last N supervisor log lines (default 40)
 */
import { readFileSync } from 'node:fs'
import { engineStatus, ensureEngine, stopEngine, supervisorLogPath } from './engine-manager.mjs'

const USAGE = 'usage: msw-engine <status|start|stop [--force]|logs [N]>'
const DEFAULT_LOG_LINES = 40

const print = (value) =>
  console.log(typeof value === 'string' ? value : JSON.stringify(value, null, 2))

async function run([command, ...rest]) {
  switch (command) {
    case 'status':
      return print(await engineStatus())
    case 'start': {
      const started = Date.now()
      const result = await ensureEngine({ onStatus: (msg) => console.error(msg) })
      print({ ...result, elapsedMs: Date.now() - started })
      for (const warning of result.warnings ?? []) {
        console.error(`Warning: ${warning}`)
      }
      if (!result.loggedIn) {
        console.error(
          'Warning: not signed in to MSW (no msw-token.txt). Sign in once from the MSW Agent app.'
        )
      }
      return
    }
    case 'stop':
      return print(await stopEngine({ force: rest.includes('--force') }))
    case 'logs': {
      const lines = Number(rest[0]) || DEFAULT_LOG_LINES
      try {
        return print(
          readFileSync(supervisorLogPath(), 'utf8')
            .trimEnd()
            .split(/\r?\n/)
            .slice(-lines)
            .join('\n')
        )
      } catch {
        return print(`(no log yet at ${supervisorLogPath()})`)
      }
    }
    default:
      console.error(USAGE)
      process.exitCode = 2
  }
}

run(process.argv.slice(2)).catch((err) => {
  console.error(`msw-engine: ${err?.message ?? err}`)
  process.exitCode = 1
})
