import { useTranslate } from '@/i18n/use-translate'
import type { CloudSyncStatusSnapshot } from '../../../../../shared/cloud-sync/cloud-sync-ipc-types'
import { SettingsGroup } from '../section-layout/SettingsGroup'
import { CloudSyncSnapshotsPanel } from './CloudSyncSnapshotsPanel'
import { CloudSyncVersionHistoryPanel } from './CloudSyncVersionHistoryPanel'
import type { CloudSyncController } from './use-cloud-sync-controller'

/** Ways back: local snapshots taken before each restore, and per-file history on the server. */
export function CloudSyncRecoveryToolsSection({
  controller,
  status
}: {
  controller: CloudSyncController
  status: CloudSyncStatusSnapshot
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <SettingsGroup
      id="cloud-sync-recovery-tools"
      title={t('settings.cloudSync.recovery.title', 'Undo and history')}
      description={t(
        'settings.cloudSync.recovery.description',
        'Undo a restore on this computer, or roll one synced file back on the server.'
      )}
      bodyClassName="py-4"
    >
      <div className="grid grid-cols-1 gap-8 xl:grid-cols-2">
        <CloudSyncSnapshotsPanel controller={controller} snapshots={status.snapshots} />
        <CloudSyncVersionHistoryPanel
          controller={controller}
          ready={status.signedIn && status.vault.hasRecoveryKey}
        />
      </div>
    </SettingsGroup>
  )
}
