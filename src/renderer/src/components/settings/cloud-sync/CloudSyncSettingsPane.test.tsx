// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { PostRestoreRegistrationResult } from '../../../../../shared/cloud-sync/cloud-sync-bot-groups-schema'
import type {
  CloudSyncApi,
  CloudSyncFileEntry,
  CloudSyncStatusSnapshot
} from '../../../../../shared/cloud-sync/cloud-sync-ipc-types'
import { CloudSyncSettingsPane } from './CloudSyncSettingsPane'

const KEY = 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8='

function statusOf(overrides: Partial<CloudSyncStatusSnapshot> = {}): CloudSyncStatusSnapshot {
  return {
    config: { supabaseUrl: '', publishableKey: '', email: '' },
    signedIn: false,
    userId: null,
    vault: {
      hasRecoveryKey: false,
      recoveryKeyFingerprint: null,
      hasCredentials: false,
      hasRefreshToken: false,
      hasPassword: false,
      sealing: { kind: 'os-keychain' },
      writeRefusal: null,
      error: null
    },
    state: { paused: false, paused_at: null, paused_reason: null, adopted_homes: {} },
    localBotCount: 0,
    localGroupCount: 0,
    snapshots: [],
    device: 'test-device',
    ...overrides
  }
}

const READY = statusOf({
  config: { supabaseUrl: 'https://p.supabase.co', publishableKey: 'sb_k', email: 'me@x.co' },
  signedIn: true,
  userId: 'user-1',
  vault: { ...statusOf().vault, hasRecoveryKey: true, recoveryKeyFingerprint: '1cfed09dab6c' },
  localBotCount: 2,
  snapshots: [
    {
      name: '20261204T101112Z',
      createdAt: '2026-12-04T10:11:12Z',
      operation: 'pull',
      prefer: 'local',
      fileCount: 3
    }
  ]
})

const entry = (path: string): CloudSyncFileEntry => ({
  scope: 'bot',
  owner: 'su',
  path,
  label: `bots/su/${path}`
})

const NO_CONFLICTS: PostRestoreRegistrationResult = {
  bots: { registered: [], alreadyRegistered: [], conflicts: [], skipped: [], idRemap: {} },
  groups: { restored: [], alreadyRegistered: [], conflicts: [], skipped: [] }
}

let api: { [K in keyof CloudSyncApi]: ReturnType<typeof vi.fn> }

function install(status: CloudSyncStatusSnapshot): void {
  api = {
    getStatus: vi.fn(async () => status),
    saveConfig: vi.fn(async () => status),
    signIn: vi.fn(async () => ({ ...status, signedIn: true })),
    signOut: vi.fn(async () => status),
    generateRecoveryKey: vi.fn(),
    importRecoveryKey: vi.fn(async () => ({ fingerprint: '1cfed09dab6c' })),
    exportRecoveryKey: vi.fn(async () => ({ fingerprint: '1cfed09dab6c', recoveryKeyB64: KEY })),
    previewPush: vi.fn(async () => ({
      added: [entry('SOUL.md')],
      updated: [],
      deletions: [],
      remoteOnly: [],
      unchangedCount: 4,
      totalLocalCount: 5,
      warnings: []
    })),
    applyPush: vi.fn(),
    previewRestore: vi.fn(async () => ({
      localOnly: [entry('local.md')],
      remoteOnly: [entry('remote.md')],
      identical: [entry('same.md')],
      differing: [entry('MEMORY.md')],
      totalRemoteCount: 3
    })),
    applyRestore: vi.fn(async () => ({
      filesWritten: 2,
      snapshotName: '20261204T101112Z',
      registration: {
        ...NO_CONFLICTS,
        bots: {
          ...NO_CONFLICTS.bots,
          conflicts: [
            {
              kind: 'name_conflict',
              folder: 'su',
              incomingId: 'incoming',
              incomingName: 'Su',
              existingBotId: 'existing',
              existingBotName: 'Su',
              existingFolder: 'su-local'
            }
          ]
        }
      }
    })),
    reconcileRegistration: vi.fn(async () => NO_CONFLICTS),
    undoSnapshot: vi.fn(async () => ({
      snapshot: '20261204T101112Z',
      targetHome: '/home/me',
      restored: 1,
      removed: 2,
      verified: 3
    })),
    listRemoteFiles: vi.fn(async () => [entry('SOUL.md')]),
    listFileVersions: vi.fn(async () => ({
      available: false,
      reason: 'Version history is not enabled on this Supabase project yet.',
      versions: []
    })),
    rollbackFile: vi.fn(),
    pause: vi.fn(async () => ({ ...status, state: { ...status.state, paused: true } })),
    resume: vi.fn(async () => status)
  }
  Object.assign(window, {
    api: { cloudSync: api, ui: { writeClipboardText: vi.fn(async () => {}) } }
  })
}

beforeEach(() => install(READY))
afterEach(cleanup)

const button = (name: string | RegExp) => screen.getByRole('button', { name })

it('guides a computer without bots through the four restore steps', async () => {
  install(statusOf())
  render(<CloudSyncSettingsPane />)
  const guide = await screen.findByTestId('cloud-sync-restore-guide')
  for (const step of ['Sign in to Supabase', 'Import your recovery key', 'Preview the restore']) {
    expect(within(guide).getByText(step)).toBeTruthy()
  }
  expect(
    within(guide).getByText('Sign in to Supabase').closest('li')?.getAttribute('aria-current')
  ).toBe('step')
})

it('hides the guide once bots exist', async () => {
  render(<CloudSyncSettingsPane />)
  await screen.findByRole('button', { name: 'Pause sync' })
  expect(screen.queryByTestId('cloud-sync-restore-guide')).toBeNull()
})

it('sends what the user typed and clears the password at once', async () => {
  install(statusOf())
  render(<CloudSyncSettingsPane />)
  const password = await screen.findByLabelText<HTMLInputElement>('Password')
  expect(password.type).toBe('password')
  expect(screen.getByLabelText<HTMLInputElement>('Supabase URL').value).toBe('')
  fireEvent.change(screen.getByLabelText('Supabase URL'), { target: { value: 'https://p.co' } })
  fireEvent.change(screen.getByLabelText('Publishable key'), { target: { value: 'sb_x' } })
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'me@x.co' } })
  fireEvent.change(password, { target: { value: 'typed-Secret-1' } })

  fireEvent.click(button('Sign in'))

  expect(password.value).toBe('')
  await waitFor(() =>
    expect(api.signIn).toHaveBeenCalledWith({
      supabaseUrl: 'https://p.co',
      publishableKey: 'sb_x',
      email: 'me@x.co',
      password: 'typed-Secret-1'
    })
  )
})

it('warns about key loss, clears an imported key and reveals an export only on request', async () => {
  render(<CloudSyncSettingsPane />)
  expect(await screen.findByText(/permanent loss of encrypted cloud data/)).toBeTruthy()
  const input = screen.getByLabelText<HTMLInputElement>('Import a recovery key')
  fireEvent.change(input, { target: { value: KEY } })
  fireEvent.click(button('Import key'))
  expect(input.value).toBe('')
  await waitFor(() => expect(api.importRecoveryKey).toHaveBeenCalledWith({ recoveryKeyB64: KEY }))

  expect(screen.queryByTestId('cloud-sync-revealed-key')).toBeNull()
  fireEvent.click(button('Export key'))
  expect((await screen.findByTestId('cloud-sync-revealed-key')).textContent).toBe(KEY)
  fireEvent.click(button('Hide key'))
  await waitFor(() => expect(screen.queryByTestId('cloud-sync-revealed-key')).toBeNull())
})

it('previews a push without deleting on the server unless asked', async () => {
  render(<CloudSyncSettingsPane />)
  const prune = await screen.findByRole('checkbox', { name: /delete remote-only files/ })
  expect(prune.getAttribute('aria-checked')).toBe('false')
  expect(button('Apply push').hasAttribute('disabled')).toBe(true)
  fireEvent.click(button('Preview push'))
  const preview = await screen.findByTestId('cloud-sync-push-preview')
  expect(api.previewPush).toHaveBeenCalledWith({ prune: false })
  expect(within(preview).getByText('bots/su/SOUL.md')).toBeTruthy()
})

it('shows all four restore groups, keeps local copies by default and resolves conflicts', async () => {
  render(<CloudSyncSettingsPane />)
  expect((await screen.findByTestId('cloud-sync-prefer')).textContent).toContain('Keep local copy')
  fireEvent.click(button('Preview restore'))
  const preview = await screen.findByTestId('cloud-sync-restore-preview')
  for (const group of ['Local only', 'Server only', 'Identical', 'Differing']) {
    expect(within(preview).getByText(group)).toBeTruthy()
  }
  expect(within(preview).getByText('bots/su/MEMORY.md')).toBeTruthy()

  fireEvent.click(button('Apply restore'))
  const conflicts = await screen.findByTestId('cloud-sync-conflicts')
  expect(api.applyRestore).toHaveBeenCalledWith({ prefer: 'local' })
  expect(within(conflicts).getByRole('radio', { name: 'Skip — keep local' })).toBeTruthy()
  fireEvent.click(within(conflicts).getByRole('radio', { name: 'Rename incoming' }))
  fireEvent.click(within(conflicts).getByRole('button', { name: 'Apply choices' }))
  await waitFor(() =>
    expect(api.reconcileRegistration).toHaveBeenCalledWith({
      resolutions: { bots: { su: 'rename' }, groups: {} }
    })
  )
})

it('pauses sync, undoes a snapshot after confirming and explains missing version history', async () => {
  render(<CloudSyncSettingsPane />)
  fireEvent.click(await screen.findByRole('button', { name: 'Pause sync' }))
  await screen.findByRole('button', { name: 'Resume sync' })
  expect(api.pause).toHaveBeenCalledWith({})

  fireEvent.click(button('Undo 20261204T101112Z'))
  const dialog = await screen.findByRole('dialog')
  fireEvent.click(within(dialog).getByRole('button', { name: 'Undo' }))
  await waitFor(() => expect(api.undoSnapshot).toHaveBeenCalledWith({ name: '20261204T101112Z' }))

  fireEvent.click(button('Load synced files'))
  fireEvent.click(await screen.findByRole('button', { name: 'bots/su/SOUL.md' }))
  fireEvent.click(button('Load history'))
  expect(await screen.findByText(/Version history is not enabled/)).toBeTruthy()
})
