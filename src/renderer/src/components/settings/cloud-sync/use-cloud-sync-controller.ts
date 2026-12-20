import { useEffect, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { readIpcErrorMessage } from '@/runtime/errors/ipc-error'
import type { PostRestoreResolutions } from '../../../../../shared/cloud-sync/cloud-sync-bot-groups-schema'
import type {
  CloudSyncApi,
  CloudSyncRestorePreview,
  CloudSyncRestoreResult,
  CloudSyncStatusSnapshot
} from '../../../../../shared/cloud-sync/cloud-sync-ipc-types'
import type { PreferMode } from '../../../../../shared/cloud-sync/cloud-sync-types'

export type CloudSyncBusyAction =
  | 'status'
  | 'config'
  | 'signIn'
  | 'signOut'
  | 'generateKey'
  | 'importKey'
  | 'exportKey'
  | 'previewPush'
  | 'applyPush'
  | 'previewRestore'
  | 'applyRestore'
  | 'reconcile'
  | 'undo'
  | 'listFiles'
  | 'listVersions'
  | 'rollback'
  | 'pause'

type RunOptions = { readonly refreshStatus?: boolean }

export type CloudSyncController = {
  readonly status: CloudSyncStatusSnapshot | null
  readonly error: string | null
  readonly busy: CloudSyncBusyAction | null
  readonly restorePreview: CloudSyncRestorePreview | null
  readonly restoreResult: CloudSyncRestoreResult | null
  /** Runs one user action at a time; resolves null (with `error` set) when it fails. */
  readonly run: <T>(
    action: CloudSyncBusyAction,
    work: (api: CloudSyncApi) => Promise<T>,
    options?: RunOptions
  ) => Promise<T | null>
  readonly updateStatus: (
    action: CloudSyncBusyAction,
    work: (api: CloudSyncApi) => Promise<CloudSyncStatusSnapshot>
  ) => Promise<boolean>
  readonly previewRestore: () => Promise<void>
  readonly applyRestore: (prefer: PreferMode) => Promise<void>
  readonly reconcile: (resolutions: PostRestoreResolutions) => Promise<void>
  readonly dismissError: () => void
}

const cloudSyncApi = (): CloudSyncApi => window.api.cloudSync

/** Main's scrubbed message; '' when there is none, shown as the generic failure. */
const failureMessage = (caught: unknown): string => readIpcErrorMessage(caught) ?? ''

async function executeCloudSyncAction<T>(
  action: CloudSyncBusyAction,
  work: (api: CloudSyncApi) => Promise<T>,
  options: RunOptions,
  setters: {
    setBusy: (value: CloudSyncBusyAction | null) => void
    setError: (value: string | null) => void
    setStatus: (value: CloudSyncStatusSnapshot | null) => void
  }
): Promise<T | null> {
  setters.setBusy(action)
  setters.setError(null)
  try {
    const result = await work(cloudSyncApi())
    if (options.refreshStatus) {
      setters.setStatus(await cloudSyncApi().getStatus())
    }
    return result
  } catch (caught) {
    setters.setError(failureMessage(caught))
    return null
  } finally {
    setters.setBusy(null)
  }
}

export function useCloudSyncController(): CloudSyncController {
  const t = useTranslate()
  const [status, setStatus] = useState<CloudSyncStatusSnapshot | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<CloudSyncBusyAction | null>(null)
  const [restorePreview, setRestorePreview] = useState<CloudSyncRestorePreview | null>(null)
  const [restoreResult, setRestoreResult] = useState<CloudSyncRestoreResult | null>(null)

  // The pane's one mount load; every later read follows a user action.
  useEffect(() => {
    let active = true
    cloudSyncApi()
      .getStatus()
      .then(
        (next) => active && setStatus(next),
        (caught: unknown) => active && setError(failureMessage(caught))
      )
    return () => {
      active = false
    }
  }, [])

  const run = <T>(
    action: CloudSyncBusyAction,
    work: (api: CloudSyncApi) => Promise<T>,
    options: RunOptions = {}
  ): Promise<T | null> =>
    executeCloudSyncAction(action, work, options, { setBusy, setError, setStatus })

  const updateStatus = async (
    action: CloudSyncBusyAction,
    work: (api: CloudSyncApi) => Promise<CloudSyncStatusSnapshot>
  ): Promise<boolean> => {
    const next = await run(action, work)
    if (next !== null) {
      setStatus(next)
    }
    return next !== null
  }

  const previewRestore = async (): Promise<void> => {
    const preview = await run('previewRestore', (api) => api.previewRestore())
    setRestorePreview(preview)
    if (preview !== null) {
      setRestoreResult(null)
    }
  }

  const applyRestore = async (prefer: PreferMode): Promise<void> => {
    const result = await run('applyRestore', (api) => api.applyRestore({ prefer }), {
      refreshStatus: true
    })
    if (result !== null) {
      setRestoreResult(result)
      setRestorePreview(null)
    }
  }

  const reconcile = async (resolutions: PostRestoreResolutions): Promise<void> => {
    const registration = await run(
      'reconcile',
      (api) => api.reconcileRegistration({ resolutions }),
      { refreshStatus: true }
    )
    if (registration !== null) {
      setRestoreResult((current) => current && { ...current, registration })
    }
  }

  return {
    status,
    error:
      error === null ? null : error || t('settings.cloudSync.genericError', 'Cloud Sync failed.'),
    busy,
    restorePreview,
    restoreResult,
    run,
    updateStatus,
    previewRestore,
    applyRestore,
    reconcile,
    dismissError: () => setError(null)
  }
}
