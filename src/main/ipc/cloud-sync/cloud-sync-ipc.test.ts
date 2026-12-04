import type { IpcMainInvokeEvent } from 'electron'
import { describe, expect, it, vi } from 'vitest'
import { CLOUD_SYNC_IPC_CHANNELS } from '../../../shared/cloud-sync/cloud-sync-ipc-channels'
import type { CloudSyncService } from '../../cloud-sync/cloud-sync-service'
import type { IpcHandleListener } from '../lazy-ipc-handle-group'
import { CLOUD_SYNC_UNTRUSTED_SENDER, registerCloudSyncHandlers } from './cloud-sync-ipc'
import { redactCloudSyncSecrets } from './cloud-sync-ipc-errors'

const PASSWORD = 'Tr0ub4dor&3-password'
const JWT = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1c2VyLTEifQ.c2lnbmF0dXJlLXZhbHVlLTEyMw'
const RECOVERY_KEY = Buffer.alloc(32, 7).toString('base64')

type Invoke = (channel: string, input?: unknown, trusted?: boolean) => Promise<unknown>

function harness(service: Partial<Record<keyof CloudSyncService, unknown>>): {
  invoke: Invoke
  channels: string[]
  logged: string[]
} {
  const handlers = new Map<string, IpcHandleListener>()
  const logged: string[] = []
  registerCloudSyncHandlers(
    { handle: (channel, listener) => handlers.set(channel, listener) },
    {
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: each test calls only the methods it stubs.
      service: () => service as CloudSyncService,
      isTrustedSender: (sender) => sender.id === 1,
      logError: (_channel, message) => logged.push(message)
    }
  )
  const invoke: Invoke = async (channel, input, trusted = true) => {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: handlers read only event.sender.
    const event = { sender: { id: trusted ? 1 : 2 } } as unknown as IpcMainInvokeEvent
    return handlers.get(channel)?.(event, input)
  }
  return { invoke, channels: [...handlers.keys()], logged }
}

describe('cloudSync IPC', () => {
  it('registers every contract channel and refuses senders other than the Orca window', async () => {
    const getStatus = vi.fn(async () => ({}))
    const { invoke, channels } = harness({ getStatus })
    expect(channels.toSorted()).toEqual([...CLOUD_SYNC_IPC_CHANNELS].toSorted())

    await expect(invoke('cloudSync:getStatus', undefined, false)).rejects.toThrow(
      CLOUD_SYNC_UNTRUSTED_SENDER
    )
    expect(getStatus).not.toHaveBeenCalled()
  })

  it('rejects malformed input before it reaches the service', async () => {
    const service = {
      saveConfig: vi.fn(),
      signIn: vi.fn(),
      previewPush: vi.fn(),
      rollbackFile: vi.fn(),
      applyRestore: vi.fn(),
      undoSnapshot: vi.fn()
    }
    const { invoke } = harness(service)
    const config = { supabaseUrl: 'https://x.supabase.co', publishableKey: 'sb_key', email: '' }
    const rejected: [string, unknown][] = [
      ['cloudSync:saveConfig', { ...config, supabaseUrl: 'http://x.supabase.co' }],
      ['cloudSync:saveConfig', { ...config, supabaseUrl: 'https://user:pw@x.supabase.co' }],
      ['cloudSync:saveConfig', { ...config, publishableKey: 'has space' }],
      ['cloudSync:saveConfig', { ...config, password: PASSWORD }],
      ['cloudSync:signIn', { email: 'not-an-email', password: PASSWORD }],
      ['cloudSync:signIn', { email: 'a@b.co', password: '' }],
      ['cloudSync:previewPush', { prune: 'yes' }],
      ['cloudSync:rollbackFile', { scope: 'bot', owner: 'su', path: 'SOUL.md', version: 0 }],
      ['cloudSync:rollbackFile', { scope: 'secrets', owner: 'su', path: 'x', version: 1 }],
      ['cloudSync:applyRestore', { prefer: 'theirs' }],
      ['cloudSync:applyRestore', { resolutions: { bots: { su: 'overwrite' } } }],
      ['cloudSync:undoSnapshot', { name: '../../etc' }]
    ]
    for (const [channel, input] of rejected) {
      await expect(invoke(channel, input), channel).rejects.toThrow('Invalid Cloud Sync request')
    }
    for (const call of Object.values(service)) {
      expect(call).not.toHaveBeenCalled()
    }
  })

  it('defaults a restore to keeping local files and passes parsed input through', async () => {
    const applyRestore = vi.fn(async () => ({}))
    const signIn = vi.fn(async () => ({}))
    const { invoke } = harness({ applyRestore, signIn })

    await invoke('cloudSync:applyRestore', {})
    await invoke('cloudSync:signIn', { email: ' a@b.co ', password: PASSWORD })

    expect(applyRestore).toHaveBeenCalledWith('local', undefined)
    expect(signIn).toHaveBeenCalledWith({ email: 'a@b.co', password: PASSWORD })
  })

  it('never lets a password, token or recovery key out in an error', async () => {
    const leak = `sign-in failed for ${PASSWORD} with Bearer ${JWT} key ${RECOVERY_KEY}`
    const { invoke, logged } = harness({
      signIn: vi.fn(async () => {
        throw new Error(leak)
      }),
      importRecoveryKey: vi.fn(async () => {
        throw new Error(`bad key ${RECOVERY_KEY}`)
      })
    })

    const failure = await invoke('cloudSync:signIn', { email: 'a@b.co', password: PASSWORD }).then(
      () => null,
      (error: unknown) => error
    )
    const keyFailure = await invoke('cloudSync:importRecoveryKey', {
      recoveryKeyB64: RECOVERY_KEY
    }).then(
      () => null,
      (error: unknown) => error
    )

    for (const error of [failure, keyFailure]) {
      expect(error).toBeInstanceOf(Error)
      const message = error instanceof Error ? error.message : ''
      expect(message).toContain('[redacted]')
      for (const secret of [PASSWORD, JWT, RECOVERY_KEY]) {
        expect(message).not.toContain(secret)
        expect(String(error instanceof Error ? error.stack : '')).not.toContain(secret)
      }
    }
    expect(logged.join('\n')).not.toContain(PASSWORD)
    expect(redactCloudSyncSecrets('refresh v1RefreshTokenAbCdEf0123456789xyz')).toBe(
      'refresh [redacted]'
    )
    expect(redactCloudSyncSecrets('fingerprint 1cfed09dab6c at /home/me/.config')).toBe(
      'fingerprint 1cfed09dab6c at /home/me/.config'
    )
  })
})
