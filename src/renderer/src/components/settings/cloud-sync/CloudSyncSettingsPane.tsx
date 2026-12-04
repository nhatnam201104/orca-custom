import { Loader2 } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { CloudSyncAccountSection } from './CloudSyncAccountSection'
import { CloudSyncKeySection } from './CloudSyncKeySection'
import { CloudSyncRecoveryToolsSection } from './CloudSyncRecoveryToolsSection'
import { CloudSyncRestoreGuide } from './CloudSyncRestoreGuide'
import { CloudSyncStatusStrip } from './CloudSyncStatusStrip'
import { CloudSyncTransferSection } from './CloudSyncTransferSection'
import { useCloudSyncController } from './use-cloud-sync-controller'

/** Settings → Cloud Sync: encrypted, user-started backup and restore of bots and Claude skills. */
export function CloudSyncSettingsPane(): React.JSX.Element {
  const t = useTranslate()
  const controller = useCloudSyncController()
  const { status, error } = controller
  if (status === null) {
    return error ? (
      <p role="alert" className="text-sm text-destructive">
        {error}
      </p>
    ) : (
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" />
        {t('settings.cloudSync.loading', 'Reading Cloud Sync status…')}
      </p>
    )
  }
  return (
    <div className="space-y-8">
      <CloudSyncStatusStrip controller={controller} />
      <CloudSyncRestoreGuide controller={controller} />
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <CloudSyncAccountSection controller={controller} status={status} />
        <CloudSyncKeySection controller={controller} status={status} />
      </div>
      <CloudSyncTransferSection controller={controller} status={status} />
      <CloudSyncRecoveryToolsSection controller={controller} status={status} />
    </div>
  )
}
