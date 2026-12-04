import { useTranslate } from '@/i18n/use-translate'
import type { CloudSyncStatusSnapshot } from '../../../../../shared/cloud-sync/cloud-sync-ipc-types'
import { SettingsGroup } from '../section-layout/SettingsGroup'
import { CloudSyncPushPanel } from './CloudSyncPushPanel'
import { CloudSyncRestorePanel } from './CloudSyncRestorePanel'
import { CloudSyncRestoreResultPanel } from './CloudSyncRestoreResultPanel'
import type { CloudSyncController } from './use-cloud-sync-controller'

/** Push and restore side by side on wide windows; each needs a sign-in, a key and no pause. */
export function CloudSyncTransferSection({
  controller,
  status
}: {
  controller: CloudSyncController
  status: CloudSyncStatusSnapshot
}): React.JSX.Element {
  const t = useTranslate()
  const ready = status.signedIn && status.vault.hasRecoveryKey && !status.state.paused
  return (
    <SettingsGroup
      id="cloud-sync-transfer"
      title={t('settings.cloudSync.transfer.title', 'Back up and restore')}
      description={
        ready
          ? t(
              'settings.cloudSync.transfer.description',
              'Bots, their memory and skills, and your Claude skills, agents, rules and MCP servers. Nothing syncs until you apply a preview.'
            )
          : status.state.paused
            ? t(
                'settings.cloudSync.transfer.paused',
                'Sync is paused. Resume it to back up or restore.'
              )
            : t(
                'settings.cloudSync.transfer.notReady',
                'Sign in and set up a recovery key to back up or restore.'
              )
      }
      bodyClassName="py-4"
    >
      <div className="grid grid-cols-1 gap-8 xl:grid-cols-2">
        <CloudSyncPushPanel controller={controller} ready={ready} />
        <CloudSyncRestorePanel controller={controller} ready={ready} />
      </div>
      {controller.restoreResult ? (
        <div className="mt-4">
          <CloudSyncRestoreResultPanel
            // A new restore starts with fresh conflict choices.
            key={controller.restoreResult.snapshotName ?? 'no-snapshot'}
            controller={controller}
            result={controller.restoreResult}
          />
        </div>
      ) : null}
    </SettingsGroup>
  )
}
