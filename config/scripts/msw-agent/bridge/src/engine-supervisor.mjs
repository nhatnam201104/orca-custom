/**
 * Headless MSW engine supervisor: does what the MSW desktop app does at boot,
 * minus the window. Run it with MSW's bundled node, detached, with stdout
 * redirected to a log file (see engine-manager.mjs). Never run it on a stdio
 * pipe that carries a protocol: the MSW launcher prints banners to stdout.
 *
 *   1. start agent-server + automation + 28080 hub (dev-with-automation main())
 *   2. pin the LLM to the MSW AI Gateway, then re-pin every 15 s
 *   3. stop gracefully through MSW's own shutdown() when stop.request appears
 *
 * MSW's own OTA auto-update is deliberately NOT run here; the desktop app owns
 * updating its install.
 */
import { existsSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { buildEngineEnv, resolveMswInstall } from './msw-install.mjs'
import { HUB_PORT } from './engine-client.mjs'
import { stopLeftoverEngine } from './engine-teardown.mjs'
import {
  clearOwnRuntimeRecord,
  paths,
  readJson,
  releaseStartLockHeldBy,
  writeJsonAtomic
} from './state-files.mjs'
import {
  GATEWAY_PIN_INTERVAL_MS,
  STOP_POLL_INTERVAL_MS,
  SUPERVISOR_OWNER,
  engineReadyTimeoutMs
} from './engine-supervisor-constants.mjs'

const log = (msg) => console.log(`[${new Date().toISOString()}] [msw-orca] ${msg}`)
const startedAt = new Date().toISOString()
let engineMayBeRunning = false

function importMsw(install, file) {
  return import(
    `${pathToFileURL(join(install.scriptsDir, file)).href}?v=${encodeURIComponent(install.version)}`
  )
}

function writeState(install, phase) {
  writeJsonAtomic(paths.supervisorState(), {
    pid: process.pid,
    phase,
    mswVersion: install.version,
    startedAt
  })
}

async function startEngine(install) {
  const { main } = await importMsw(install, 'dev-with-automation.mjs')
  engineMayBeRunning = true
  // Same options the MSW IDE extension uses for its headless engine.
  const result = await main({
    bannerTitle: 'MSW Agent (Orca headless)',
    staticMode: true,
    staticDir: install.buildDir,
    launchFrontend: false,
    launchAutomation: true,
    mode: 'agent-canvas',
    isPublic: false,
    marsWebBridge: false,
    skipNpmCheck: true,
    agentServerReadyTimeoutMs: engineReadyTimeoutMs(),
    // MSW has already stopped every service when it calls this.
    onStackFailure: (err) => {
      engineMayBeRunning = false
      log(`engine stack failed: ${err?.message ?? err}`)
      process.exit(1)
    }
  })
  if (result?.agentServerReady === false) {
    throw new Error('agent-server did not become ready in time')
  }
}

/** Pin now and every 15 s. Failures (including an import failure after an MSW update) are logged and retried. */
function startGatewayPinLoop(install) {
  let inFlight = false
  const pin = async () => {
    if (inFlight) {
      return
    }
    inFlight = true
    try {
      const { pinGateway } = await importMsw(install, 'msw-gateway.mjs')
      await pinGateway({ log: (msg) => log(`gateway: ${msg}`) })
    } catch (err) {
      log(`gateway pin error: ${err?.message ?? err}`)
    } finally {
      inFlight = false
    }
  }
  setInterval(pin, GATEWAY_PIN_INTERVAL_MS)
  return pin()
}

/** Poll for stop.request; a request addressed to this pid triggers MSW's own graceful shutdown. */
function startStopWatcher(install) {
  const timer = setInterval(async () => {
    const file = paths.stopRequest()
    if (!existsSync(file) || readJson(file)?.pid !== process.pid) {
      return
    }
    clearInterval(timer)
    rmSync(file, { force: true })
    log('stop requested')
    writeState(install, 'stopping')
    if (process.listenerCount('SIGTERM') > 0) {
      process.emit('SIGTERM') // MSW's shutdown(): stop services, run shutdown hooks, exit(0)
      return
    }
    await stopLeftoverEngine({ install })
    process.exit(0)
  }, STOP_POLL_INTERVAL_MS)
}

function cleanupOnExit() {
  if (readJson(paths.supervisorState())?.pid === process.pid) {
    rmSync(paths.supervisorState(), { force: true })
  }
  clearOwnRuntimeRecord(process.pid)
  releaseStartLockHeldBy(process.pid)
}

async function run() {
  const install = resolveMswInstall()
  Object.assign(process.env, buildEngineEnv(install, process.env)) // process boundary: MSW reads process.env
  process.argv.splice(2) // MSW's launcher parses process.argv; give it none.
  process.on('exit', cleanupOnExit)

  writeState(install, 'starting')
  startStopWatcher(install)
  log(`starting MSW ${install.version} engine headless from ${install.resourcesDir}`)
  if (install.pythonRuntimeDir === null) {
    log('no bundled Python runtime: MSW runs Python through uv, downloading it on the first start')
  }
  for (const warning of install.warnings) {
    log(`warning: ${warning}`)
  }

  try {
    await startEngine(install)
  } catch (err) {
    if (engineMayBeRunning) {
      log('engine start failed; stopping the services it left running')
      await stopLeftoverEngine({ install }).catch((e) => log(`teardown error: ${e?.message ?? e}`))
    }
    throw err
  }
  log('engine ready; pinning MSW AI Gateway')
  await startGatewayPinLoop(install)

  writeState(install, 'running')
  releaseStartLockHeldBy(process.pid) // handed over by the client that spawned us
  // Same record the desktop app and IDE extension write, so they attach instead of fighting for the ports.
  writeJsonAtomic(paths.runtimeRecord(), {
    service: 'msw-agent',
    owner: SUPERVISOR_OWNER,
    pid: process.pid,
    port: HUB_PORT,
    apiVersion: 1,
    version: install.version,
    startedAt
  })
  log('running')
}

run().catch((err) => {
  log(`fatal: ${err?.stack ?? err}`)
  process.exit(1)
})
