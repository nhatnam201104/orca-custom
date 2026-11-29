/**
 * Kill MSW engine processes left behind on 28000/28001/28080. Only processes
 * whose command line is an MSW engine piece (MSW's own matcher) or this
 * install's hub script are touched; foreign software is never killed.
 */
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { ENGINE_PORTS, HUB_PORT } from './engine-client.mjs'
import {
  findPortOwnerPids,
  getProcessCommandLine,
  isMswHubCommand,
  isPortOpen,
  killProcessTree,
  sleep
} from './process-utils.mjs'

const FREE_PORTS_TIMEOUT_MS = 10_000

export async function stopLeftoverEngine({ install }) {
  const { isMswEngineCommand } = await import(
    pathToFileURL(join(install.libDir, 'engine-ports.mjs')).href
  )
  const killed = []
  const matchers = [
    ...ENGINE_PORTS.map((port) => [port, (cmd) => isMswEngineCommand(cmd)]),
    [HUB_PORT, (cmd) => isMswHubCommand(cmd, install)]
  ]
  for (const [port, matches] of matchers) {
    for (const pid of await findPortOwnerPids(port)) {
      if (killed.includes(pid) || !matches(await getProcessCommandLine(pid))) {
        continue
      }
      await killProcessTree(pid)
      killed.push(pid)
    }
  }
  const ports = [...ENGINE_PORTS, HUB_PORT]
  const deadline = Date.now() + FREE_PORTS_TIMEOUT_MS
  let open = await Promise.all(ports.map((p) => isPortOpen(p)))
  while (open.some(Boolean) && Date.now() < deadline) {
    await sleep(250)
    open = await Promise.all(ports.map((p) => isPortOpen(p)))
  }
  return { killedLeftoverPids: killed, portsFreed: !open.some(Boolean) }
}
