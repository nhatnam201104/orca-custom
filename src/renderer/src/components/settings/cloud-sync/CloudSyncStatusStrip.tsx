import { CircleAlert, Cloud, CloudOff, KeyRound, Pause, Play, X } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import type { CloudSyncStatusSnapshot } from '../../../../../shared/cloud-sync/cloud-sync-ipc-types'
import { formatCloudSyncTime } from './cloud-sync-format'
import type { CloudSyncController } from './use-cloud-sync-controller'

function countsSummary(counts: Readonly<Record<string, number>> | null | undefined): string {
  return Object.entries(counts ?? {})
    .filter(([, value]) => value > 0)
    .map(([name, value]) => `${name.replaceAll('_', ' ')} ${value}`)
    .join(' · ')
}

function LastSync({ status }: { status: CloudSyncStatusSnapshot }): React.JSX.Element {
  const t = useTranslate()
  const locale = useIntlLocale()
  const { state } = status
  if (!state.last_sync_at) {
    return (
      <span className="text-muted-foreground">
        {t('settings.cloudSync.status.neverSynced', 'No sync on this computer yet')}
      </span>
    )
  }
  const summary = countsSummary(state.last_sync_counts)
  return (
    <span className="text-muted-foreground">
      {t('settings.cloudSync.status.lastSync', 'Last {{action}}: {{time}}', {
        action: state.last_sync_action ?? 'sync',
        time: formatCloudSyncTime(state.last_sync_at, locale)
      })}
      {summary ? <span className="ml-1 tabular-nums">({summary})</span> : null}
    </span>
  )
}

/** Connection, key and last-sync facts in one line, with Pause/Resume and the last error. */
export function CloudSyncStatusStrip({
  controller
}: {
  controller: CloudSyncController
}): React.JSX.Element | null {
  const t = useTranslate()
  const { status, busy, error } = controller
  if (status === null) {
    return null
  }
  const { paused } = status.state
  const fingerprint = status.vault.recoveryKeyFingerprint
  const togglePause = () =>
    void controller.updateStatus('pause', (api) => (paused ? api.resume() : api.pause({})))
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
        <Badge variant={status.signedIn ? 'secondary' : 'outline'}>
          {status.signedIn ? <Cloud /> : <CloudOff />}
          {status.signedIn
            ? t('settings.cloudSync.status.connected', 'Signed in')
            : t('settings.cloudSync.status.signedOut', 'Not signed in')}
        </Badge>
        {paused ? (
          <Badge variant="warning">
            <Pause />
            {t('settings.cloudSync.status.paused', 'Paused')}
          </Badge>
        ) : null}
        {status.config.email ? <span className="truncate">{status.config.email}</span> : null}
        <span className="inline-flex items-center gap-1.5 text-muted-foreground">
          <KeyRound className="size-3.5" />
          {fingerprint ? (
            <span className="font-mono text-xs text-foreground">{fingerprint}</span>
          ) : (
            t('settings.cloudSync.status.noKey', 'No recovery key')
          )}
        </span>
        <LastSync status={status} />
        <Button
          className="ml-auto"
          variant="outline"
          size="sm"
          disabled={busy !== null}
          onClick={togglePause}
        >
          {paused ? <Play /> : <Pause />}
          {paused
            ? t('settings.cloudSync.status.resume', 'Resume sync')
            : t('settings.cloudSync.status.pause', 'Pause sync')}
        </Button>
      </div>
      {error ? (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
        >
          <CircleAlert className="mt-0.5 size-4 shrink-0" />
          <p className="min-w-0 flex-1 break-words">{error}</p>
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={t('settings.cloudSync.dismissError', 'Dismiss')}
            onClick={controller.dismissError}
          >
            <X />
          </Button>
        </div>
      ) : null}
    </div>
  )
}
