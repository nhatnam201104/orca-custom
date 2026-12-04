import { useState } from 'react'
import { CloudDownload, ScanSearch } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useTranslate } from '@/i18n/use-translate'
import type { PreferMode } from '../../../../../shared/cloud-sync/cloud-sync-types'
import { CloudSyncCount } from './CloudSyncCount'
import { CloudSyncFileList } from './CloudSyncFileList'
import type { CloudSyncController } from './use-cloud-sync-controller'

const PREFER_MODES: readonly PreferMode[] = ['local', 'remote', 'newer']

function isPreferMode(value: string): value is PreferMode {
  return PREFER_MODES.some((mode) => mode === value)
}

/** Restore: decrypt and compare everything on the server, show the four groups, then apply. */
export function CloudSyncRestorePanel({
  controller,
  ready
}: {
  controller: CloudSyncController
  ready: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const [prefer, setPrefer] = useState<PreferMode>('local')
  const preview = controller.restorePreview
  const disabled = controller.busy !== null || !ready
  const preferLabels: Record<PreferMode, string> = {
    local: t(
      'settings.cloudSync.restore.preferLocal',
      'Keep local copy — save server copy as .remote-<time>'
    ),
    remote: t('settings.cloudSync.restore.preferRemote', 'Overwrite with server copy'),
    newer: t('settings.cloudSync.restore.preferNewer', 'Keep newer — save the other as .conflict')
  }

  return (
    <section className="space-y-3" aria-labelledby="cloud-sync-restore-title">
      <h4 id="cloud-sync-restore-title" className="text-sm font-semibold">
        {t('settings.cloudSync.restore.title', 'Restore: bring files to this computer')}
      </h4>
      <div className="space-y-1.5">
        <Label id="cloud-sync-prefer-label">
          {t('settings.cloudSync.restore.prefer', 'When a file differs')}
        </Label>
        <Select value={prefer} onValueChange={(value) => isPreferMode(value) && setPrefer(value)}>
          <SelectTrigger
            size="sm"
            className="w-full max-w-md"
            aria-labelledby="cloud-sync-prefer-label"
            data-testid="cloud-sync-prefer"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {PREFER_MODES.map((mode) => (
              <SelectItem key={mode} value={mode}>
                {preferLabels[mode]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          variant="outline"
          size="sm"
          disabled={disabled}
          onClick={() => void controller.previewRestore()}
        >
          <ScanSearch />
          {t('settings.cloudSync.restore.preview', 'Preview restore')}
        </Button>
        <Button
          size="sm"
          disabled={disabled || preview === null}
          onClick={() => void controller.applyRestore(prefer)}
        >
          <CloudDownload />
          {t('settings.cloudSync.restore.apply', 'Apply restore')}
        </Button>
      </div>
      {preview ? (
        <div className="space-y-3" data-testid="cloud-sync-restore-preview">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <CloudSyncCount
              label={t('settings.cloudSync.restore.remoteOnly', 'Server only')}
              value={preview.remoteOnly.length}
            />
            <CloudSyncCount
              label={t('settings.cloudSync.restore.differing', 'Differing')}
              value={preview.differing.length}
            />
            <CloudSyncCount
              label={t('settings.cloudSync.restore.identical', 'Identical')}
              value={preview.identical.length}
            />
            <CloudSyncCount
              label={t('settings.cloudSync.restore.localOnly', 'Local only')}
              value={preview.localOnly.length}
            />
          </div>
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
            <CloudSyncFileList
              testId="cloud-sync-group-remote-only"
              title={t(
                'settings.cloudSync.restore.remoteOnlyList',
                'Server only — will be written'
              )}
              entries={preview.remoteOnly}
            />
            <CloudSyncFileList
              testId="cloud-sync-group-differing"
              title={t(
                'settings.cloudSync.restore.differingList',
                'Differing — handled as chosen above'
              )}
              entries={preview.differing}
            />
            <CloudSyncFileList
              testId="cloud-sync-group-identical"
              title={t('settings.cloudSync.restore.identicalList', 'Identical — left alone')}
              entries={preview.identical}
            />
            <CloudSyncFileList
              testId="cloud-sync-group-local-only"
              title={t('settings.cloudSync.restore.localOnlyList', 'Local only — never touched')}
              entries={preview.localOnly}
            />
          </div>
        </div>
      ) : null}
    </section>
  )
}
