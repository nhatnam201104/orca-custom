import { useState } from 'react'
import { CloudUpload, ScanSearch } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { useTranslate } from '@/i18n/use-translate'
import type {
  CloudSyncPushPreview,
  CloudSyncPushResult
} from '../../../../../shared/cloud-sync/cloud-sync-ipc-types'
import { CloudSyncConfirmDialog, type CloudSyncConfirmRequest } from './CloudSyncConfirmDialog'
import { CloudSyncFileList } from './CloudSyncFileList'
import { CloudSyncCount } from './CloudSyncCount'
import type { CloudSyncController } from './use-cloud-sync-controller'

/** Back up: preview what would upload (and, only if asked, delete on the server), then apply it. */
export function CloudSyncPushPanel({
  controller,
  ready
}: {
  controller: CloudSyncController
  ready: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const [prune, setPrune] = useState(false)
  const [preview, setPreview] = useState<CloudSyncPushPreview | null>(null)
  const [result, setResult] = useState<CloudSyncPushResult | null>(null)
  const [confirm, setConfirm] = useState<CloudSyncConfirmRequest | null>(null)
  const disabled = controller.busy !== null || !ready

  const runPreview = async () => {
    setResult(null)
    setPreview(await controller.run('previewPush', (api) => api.previewPush({ prune })))
  }
  const apply = async () => {
    const pushed = await controller.run('applyPush', (api) => api.applyPush({ prune }), {
      refreshStatus: true
    })
    if (pushed !== null) {
      setResult(pushed)
      setPreview(null)
    }
  }
  const requestApply = () => {
    if (!preview || preview.deletions.length === 0) {
      void apply()
      return
    }
    setConfirm({
      title: t('settings.cloudSync.push.confirmDeleteTitle', 'Delete files on the server?'),
      description: t(
        'settings.cloudSync.push.confirmDeleteDescription',
        '{{count}} files that are not on this computer will be marked deleted on the server. Other computers stop restoring them.',
        { count: preview.deletions.length }
      ),
      confirmLabel: t('settings.cloudSync.push.confirmDelete', 'Push and delete'),
      destructive: true,
      onConfirm: () => void apply()
    })
  }

  return (
    <section className="space-y-3" aria-labelledby="cloud-sync-push-title">
      <h4 id="cloud-sync-push-title" className="text-sm font-semibold">
        {t('settings.cloudSync.push.title', 'Push: back up this computer')}
      </h4>
      <div className="flex items-center gap-2">
        <Checkbox
          id="cloud-sync-prune"
          checked={prune}
          onCheckedChange={(checked) => {
            setPrune(checked === true)
            setPreview(null)
          }}
        />
        <Label htmlFor="cloud-sync-prune" variant="control">
          {t('settings.cloudSync.push.prune', 'Also delete remote-only files on server')}
        </Label>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" disabled={disabled} onClick={() => void runPreview()}>
          <ScanSearch />
          {t('settings.cloudSync.push.preview', 'Preview push')}
        </Button>
        <Button size="sm" disabled={disabled || preview === null} onClick={requestApply}>
          <CloudUpload />
          {t('settings.cloudSync.push.apply', 'Apply push')}
        </Button>
      </div>
      {preview ? (
        <div className="space-y-3" data-testid="cloud-sync-push-preview">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <CloudSyncCount
              label={t('settings.cloudSync.push.added', 'Added')}
              value={preview.added.length}
            />
            <CloudSyncCount
              label={t('settings.cloudSync.push.updated', 'Updated')}
              value={preview.updated.length}
            />
            <CloudSyncCount
              label={t('settings.cloudSync.push.deleted', 'Delete')}
              value={preview.deletions.length}
            />
            <CloudSyncCount
              label={t('settings.cloudSync.push.unchanged', 'Unchanged')}
              value={preview.unchangedCount}
            />
          </div>
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
            <CloudSyncFileList
              title={t('settings.cloudSync.push.added', 'Added')}
              entries={preview.added}
            />
            <CloudSyncFileList
              title={t('settings.cloudSync.push.updated', 'Updated')}
              entries={preview.updated}
            />
            {preview.deletions.length > 0 ? (
              <CloudSyncFileList
                title={t('settings.cloudSync.push.deleted', 'Delete')}
                entries={preview.deletions}
              />
            ) : null}
          </div>
          {preview.warnings.map((warning) => (
            <p key={warning} className="text-xs text-muted-foreground">
              {warning}
            </p>
          ))}
        </div>
      ) : null}
      {result ? (
        <p role="status" className="text-sm text-muted-foreground">
          {t(
            'settings.cloudSync.push.result',
            'Pushed: {{uploaded}} uploaded, {{deleted}} deleted, {{unchanged}} unchanged.',
            { uploaded: result.uploaded, deleted: result.deleted, unchanged: result.unchanged }
          )}
        </p>
      ) : null}
      <CloudSyncConfirmDialog request={confirm} onClose={() => setConfirm(null)} />
    </section>
  )
}
