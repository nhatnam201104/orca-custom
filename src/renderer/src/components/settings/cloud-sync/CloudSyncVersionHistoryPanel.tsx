import { useState } from 'react'
import { History, ListTree, RotateCcw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type {
  CloudSyncFileEntry,
  CloudSyncVersionListResult,
  CloudSyncVersionRow
} from '../../../../../shared/cloud-sync/cloud-sync-ipc-types'
import { CloudSyncConfirmDialog, type CloudSyncConfirmRequest } from './CloudSyncConfirmDialog'
import { cloudSyncEntryKey, formatCloudSyncTime } from './cloud-sync-format'
import type { CloudSyncController } from './use-cloud-sync-controller'

const MAX_LISTED_FILES = 200

/** Pick a synced file, read its server-side versions, and make an older one current again. */
export function CloudSyncVersionHistoryPanel({
  controller,
  ready
}: {
  controller: CloudSyncController
  ready: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const locale = useIntlLocale()
  const [files, setFiles] = useState<CloudSyncFileEntry[] | null>(null)
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<CloudSyncFileEntry | null>(null)
  const [history, setHistory] = useState<CloudSyncVersionListResult | null>(null)
  const [confirm, setConfirm] = useState<CloudSyncConfirmRequest | null>(null)
  const disabled = controller.busy !== null || !ready
  const needle = query.trim().toLowerCase()
  const matches = (files ?? []).filter((file) => file.label.toLowerCase().includes(needle))

  const loadFiles = async () =>
    setFiles(await controller.run('listFiles', (api) => api.listRemoteFiles()))
  const loadHistory = async (file: CloudSyncFileEntry) => {
    const { scope, owner, path } = file
    setHistory(
      await controller.run('listVersions', (api) => api.listFileVersions({ scope, owner, path }))
    )
  }
  const rollback = async (file: CloudSyncFileEntry, row: CloudSyncVersionRow) => {
    const { scope, owner, path } = file
    const done = await controller.run('rollback', (api) =>
      api.rollbackFile({ scope, owner, path, version: row.version })
    )
    if (done !== null) {
      await loadHistory(file)
    }
  }
  const requestRollback = (file: CloudSyncFileEntry, row: CloudSyncVersionRow) =>
    setConfirm({
      title: t('settings.cloudSync.versions.confirmTitle', 'Roll back to v{{version}}?', {
        version: row.version
      }),
      description: t(
        'settings.cloudSync.versions.confirmDescription',
        '{{file}} v{{version}} becomes the current server copy. Restore on each computer to bring it down; newer versions stay in history.',
        { file: file.label, version: row.version }
      ),
      confirmLabel: t('settings.cloudSync.versions.rollback', 'Roll back'),
      onConfirm: () => void rollback(file, row)
    })

  return (
    <section className="space-y-3" aria-labelledby="cloud-sync-versions-title">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 id="cloud-sync-versions-title" className="text-sm font-semibold">
          {t('settings.cloudSync.versions.title', 'Version history')}
        </h4>
        <Button variant="outline" size="sm" disabled={disabled} onClick={() => void loadFiles()}>
          <ListTree />
          {t('settings.cloudSync.versions.loadFiles', 'Load synced files')}
        </Button>
      </div>
      {files ? (
        <div className="space-y-2">
          <Input
            aria-label={t('settings.cloudSync.versions.search', 'Filter synced files')}
            placeholder={t('settings.cloudSync.versions.search', 'Filter synced files')}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <ul className="scrollbar-sleek max-h-48 overflow-y-auto rounded-md border border-border py-1">
            {matches.slice(0, MAX_LISTED_FILES).map((file) => (
              <li key={cloudSyncEntryKey(file)}>
                <button
                  type="button"
                  aria-pressed={selected === file}
                  className={cn(
                    'block w-full truncate px-3 py-1 text-left font-mono text-2xs hover:bg-accent',
                    selected === file && 'bg-accent'
                  )}
                  onClick={() => {
                    setSelected(file)
                    setHistory(null)
                  }}
                >
                  {file.label}
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {selected ? (
        <Button
          size="sm"
          variant="outline"
          disabled={disabled}
          onClick={() => void loadHistory(selected)}
        >
          <History />
          {t('settings.cloudSync.versions.loadHistory', 'Load history')}
        </Button>
      ) : null}
      {history && !history.available ? (
        <p role="status" className="text-sm text-muted-foreground">
          {history.reason}
        </p>
      ) : null}
      {history?.available && selected ? (
        <table className="w-full text-left text-xs" data-testid="cloud-sync-version-table">
          <thead className="text-muted-foreground">
            <tr>
              <th className="py-1 font-medium">
                {t('settings.cloudSync.versions.version', 'Version')}
              </th>
              <th className="py-1 font-medium">{t('settings.cloudSync.versions.date', 'Date')}</th>
              <th className="py-1 font-medium">
                {t('settings.cloudSync.versions.device', 'Device')}
              </th>
              <th className="py-1 font-medium">
                {t('settings.cloudSync.versions.state', 'Status')}
              </th>
              <th className="py-1 font-medium">
                {t('settings.cloudSync.versions.sha', 'SHA-256')}
              </th>
              <th />
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {history.versions.map((row) => (
              <tr key={row.version}>
                <td className="py-1.5 font-mono">v{row.version}</td>
                <td className="py-1.5">{formatCloudSyncTime(row.createdAt, locale)}</td>
                <td className="py-1.5">{row.updatedByDevice ?? '—'}</td>
                <td className="py-1.5">
                  {row.deleted
                    ? t('settings.cloudSync.versions.deleted', 'Deleted')
                    : t('settings.cloudSync.versions.present', 'Present')}
                </td>
                <td className="py-1.5 font-mono">{row.sha256Prefix}</td>
                <td className="py-1.5 text-right">
                  <Button
                    variant="ghost"
                    size="xs"
                    disabled={disabled}
                    onClick={() => requestRollback(selected, row)}
                  >
                    <RotateCcw />
                    {t('settings.cloudSync.versions.rollback', 'Roll back')}
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      <CloudSyncConfirmDialog request={confirm} onClose={() => setConfirm(null)} />
    </section>
  )
}
