import { useState } from 'react'
import { Undo2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import type { CloudSyncSnapshotView } from '../../../../../shared/cloud-sync/cloud-sync-ipc-types'
import type { UndoResult } from '../../../../../shared/cloud-sync/cloud-sync-types'
import { CloudSyncConfirmDialog, type CloudSyncConfirmRequest } from './CloudSyncConfirmDialog'
import { formatCloudSyncTime } from './cloud-sync-format'
import type { CloudSyncController } from './use-cloud-sync-controller'

/** Pre-restore snapshots, newest first; Undo puts every touched file back as it was. */
export function CloudSyncSnapshotsPanel({
  controller,
  snapshots
}: {
  controller: CloudSyncController
  snapshots: readonly CloudSyncSnapshotView[]
}): React.JSX.Element {
  const t = useTranslate()
  const locale = useIntlLocale()
  const [confirm, setConfirm] = useState<CloudSyncConfirmRequest | null>(null)
  const [undone, setUndone] = useState<UndoResult | null>(null)
  const undo = async (name: string) => {
    setUndone(
      await controller.run('undo', (api) => api.undoSnapshot({ name }), { refreshStatus: true })
    )
  }
  const requestUndo = (snapshot: CloudSyncSnapshotView) =>
    setConfirm({
      title: t('settings.cloudSync.snapshots.confirmTitle', 'Undo this restore?'),
      description: t(
        'settings.cloudSync.snapshots.confirmDescription',
        'The {{count}} files it touched go back to how they were before {{name}}; files it created are removed.',
        { count: snapshot.fileCount, name: snapshot.name }
      ),
      confirmLabel: t('settings.cloudSync.snapshots.undo', 'Undo'),
      destructive: true,
      onConfirm: () => void undo(snapshot.name)
    })

  return (
    <section className="space-y-3" aria-labelledby="cloud-sync-snapshots-title">
      <h4 id="cloud-sync-snapshots-title" className="text-sm font-semibold">
        {t('settings.cloudSync.snapshots.title', 'Snapshots and undo')}
      </h4>
      {snapshots.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {t(
            'settings.cloudSync.snapshots.empty',
            'No snapshots yet. Each restore that writes files takes one first.'
          )}
        </p>
      ) : (
        <ul className="scrollbar-sleek max-h-64 divide-y divide-border overflow-y-auto rounded-md border border-border">
          {snapshots.map((snapshot) => (
            <li
              key={snapshot.name}
              className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-sm"
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate font-mono text-xs">{snapshot.name}</span>
                <span className="text-xs text-muted-foreground">
                  {t(
                    'settings.cloudSync.snapshots.meta',
                    '{{time}} · {{operation}} · {{count}} files',
                    {
                      time: formatCloudSyncTime(snapshot.createdAt, locale),
                      operation: snapshot.operation ?? '',
                      count: snapshot.fileCount
                    }
                  )}
                </span>
              </span>
              <Button
                variant="outline"
                size="sm"
                disabled={controller.busy !== null}
                aria-label={t('settings.cloudSync.snapshots.undoNamed', 'Undo {{name}}', {
                  name: snapshot.name
                })}
                onClick={() => requestUndo(snapshot)}
              >
                <Undo2 />
                {t('settings.cloudSync.snapshots.undo', 'Undo')}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {undone ? (
        <p role="status" className="text-sm text-muted-foreground">
          {t(
            'settings.cloudSync.snapshots.undone',
            'Undid {{name}}: {{restored}} files restored, {{removed}} removed.',
            { name: undone.snapshot, restored: undone.restored, removed: undone.removed }
          )}
        </p>
      ) : null}
      <CloudSyncConfirmDialog request={confirm} onClose={() => setConfirm(null)} />
    </section>
  )
}
