import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Duplex, type Readable } from 'node:stream'
import { afterEach, describe, expect, it, vi } from 'vitest'

const SOURCE = resolve(__dirname, '../../../native/provider-exec/provider-exec.c')
const SYSTEMD_MODULE = resolve(
  __dirname,
  '../../../config/scripts/msw-agent/bridge/src/engine-systemd.mjs'
)

function commandWorks(command: string, args: string[]): boolean {
  try {
    execFileSync(command, args, { stdio: 'ignore', timeout: 10_000 })
    return true
  } catch {
    return false
  }
}

const canRun =
  process.platform === 'linux' &&
  existsSync(SOURCE) &&
  commandWorks('cc', ['--version']) &&
  commandWorks('systemctl', ['--user', 'show', '--property=Version', '--value'])

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

function socket(stream: unknown): Duplex {
  if (!(stream instanceof Duplex)) {
    throw new Error('provider exec fd is not a socket')
  }
  return stream
}

function readLine(stream: Readable): Promise<string> {
  return new Promise((done, fail) => {
    let text = ''
    const onData = (chunk: Buffer): void => {
      text += chunk.toString()
      if (text.includes('\n')) {
        stream.off('data', onData)
        done(text.slice(0, text.indexOf('\n')))
      }
    }
    stream.on('data', onData)
    stream.once('error', fail)
  })
}

// The MSW engine supervisor must outlive orca-provider-exec's Linux subreaper teardown.
describe.skipIf(!canRun)('msw engine systemd launch survives provider exec teardown', () => {
  let dir = ''
  let exec: ChildProcess | undefined
  let unit = ''

  afterEach(async () => {
    exec?.kill('SIGKILL')
    if (unit) {
      try {
        execFileSync('systemctl', ['--user', 'stop', unit], { stdio: 'ignore', timeout: 15_000 })
      } catch {}
    }
    await rm(dir, { recursive: true, force: true })
  })

  it('keeps a systemd-launched child alive after the leader is torn down', async () => {
    dir = await mkdtemp(join(tmpdir(), 'msw-systemd-survival-'))
    const binary = join(dir, 'orca-provider-exec')
    execFileSync('cc', ['-std=c11', '-O2', SOURCE, '-o', binary])
    const fakeSupervisor = join(dir, 'engine-supervisor.mjs')
    writeFileSync(fakeSupervisor, 'setTimeout(() => {}, 60000)\n')
    const launchScript = join(dir, 'launch.mjs')
    writeFileSync(
      launchScript,
      `import { writeFileSync } from 'node:fs'
import { launchSupervisorViaSystemd } from ${JSON.stringify(pathToFileURL(SYSTEMD_MODULE).href)}
const r = await launchSupervisorViaSystemd({
  nodeExe: process.execPath,
  supervisorScript: ${JSON.stringify(fakeSupervisor)},
  logFile: ${JSON.stringify(join(dir, 'supervisor.log'))},
  env: process.env
})
writeFileSync(${JSON.stringify(join(dir, 'result.json'))}, JSON.stringify(r))
setTimeout(() => {}, 60000)
`
    )
    exec = spawn(
      binary,
      [
        '--cli-input-fd7',
        '1',
        '1000',
        'session',
        'stdin-end-and-sigterm',
        '--',
        process.execPath,
        launchScript
      ],
      {
        env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
        stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe', 'pipe', 'pipe', 'pipe']
      }
    )
    const [owner, gate, status] = exec.stdio.slice(3, 6).map(socket)
    await readLine(status)
    gate.write('g\n')

    await vi.waitFor(() => expect(existsSync(join(dir, 'result.json'))).toBe(true), {
      timeout: 20_000
    })
    const result = JSON.parse(readFileSync(join(dir, 'result.json'), 'utf8')) as {
      pid: number
      unit: string
    }
    unit = result.unit
    expect(alive(result.pid)).toBe(true)

    const completion = readLine(owner)
    owner.write('term\n')
    await completion
    await new Promise((done) => setTimeout(done, 1500))

    expect(alive(result.pid)).toBe(true)
  })
})
