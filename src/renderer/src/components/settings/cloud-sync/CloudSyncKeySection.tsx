import { useState } from 'react'
import { Download, Eye, KeyRound, ShieldAlert } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useTranslate } from '@/i18n/use-translate'
import type {
  CloudSyncRecoveryKeyExport,
  CloudSyncStatusSnapshot
} from '../../../../../shared/cloud-sync/cloud-sync-ipc-types'
import { SettingsGroup } from '../section-layout/SettingsGroup'
import { CloudSyncConfirmDialog, type CloudSyncConfirmRequest } from './CloudSyncConfirmDialog'
import { CloudSyncKeyRevealDialog } from './CloudSyncKeyRevealDialog'
import type { CloudSyncController } from './use-cloud-sync-controller'

/** The recovery key that encrypts every synced file: generate, import, or reveal it on request. */
export function CloudSyncKeySection({
  controller,
  status
}: {
  controller: CloudSyncController
  status: CloudSyncStatusSnapshot
}): React.JSX.Element {
  const t = useTranslate()
  const [imported, setImported] = useState('')
  const [revealed, setRevealed] = useState<CloudSyncRecoveryKeyExport | null>(null)
  const [confirm, setConfirm] = useState<CloudSyncConfirmRequest | null>(null)
  const { hasRecoveryKey, recoveryKeyFingerprint } = status.vault
  const disabled = controller.busy !== null

  const generate = async (replaceExisting: boolean) => {
    const key = await controller.run(
      'generateKey',
      (api) => api.generateRecoveryKey({ replaceExisting }),
      { refreshStatus: true }
    )
    setRevealed(key)
  }
  const requestGenerate = () => {
    if (!hasRecoveryKey) {
      void generate(false)
      return
    }
    setConfirm({
      title: t('settings.cloudSync.key.replaceTitle', 'Replace the recovery key?'),
      description: t(
        'settings.cloudSync.key.replaceDescription',
        'Files already on the server stay encrypted with the current key and cannot be restored with the new one. Export the current key first if you may need them.'
      ),
      confirmLabel: t('settings.cloudSync.key.replace', 'Replace key'),
      destructive: true,
      onConfirm: () => void generate(true)
    })
  }
  const importKey = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const sent = imported
    setImported('')
    void controller.run('importKey', (api) => api.importRecoveryKey({ recoveryKeyB64: sent }), {
      refreshStatus: true
    })
  }
  const exportKey = async () => {
    setRevealed(await controller.run('exportKey', (api) => api.exportRecoveryKey()))
  }

  return (
    <SettingsGroup
      id="cloud-sync-key"
      title={t('settings.cloudSync.key.title', 'Recovery key')}
      description={t(
        'settings.cloudSync.key.description',
        'Encrypts every file before it leaves this computer. The server never sees it.'
      )}
      bodyClassName="space-y-4 py-4"
    >
      <div className="flex items-center gap-2 text-sm">
        <KeyRound className="size-4 text-muted-foreground" />
        {recoveryKeyFingerprint ? (
          <span>
            {t('settings.cloudSync.key.fingerprint', 'Fingerprint')}{' '}
            <span className="font-mono">{recoveryKeyFingerprint}</span>
          </span>
        ) : (
          <span className="text-muted-foreground">
            {t('settings.cloudSync.key.notConfigured', 'Not configured')}
          </span>
        )}
      </div>
      <p
        role="note"
        className="flex items-start gap-2 rounded-md border border-status-warning-border bg-status-warning-background px-3 py-2 text-sm text-status-warning-foreground"
      >
        <ShieldAlert className="mt-0.5 size-4 shrink-0" />
        {t(
          'settings.cloudSync.key.lossWarning',
          'Losing your recovery key means permanent loss of encrypted cloud data. Save a copy in a safe place.'
        )}
      </p>
      <form className="space-y-1.5" onSubmit={importKey}>
        <Label htmlFor="cloud-sync-import-key">
          {t('settings.cloudSync.key.importLabel', 'Import a recovery key')}
        </Label>
        <div className="flex gap-2">
          <Input
            id="cloud-sync-import-key"
            type="password"
            value={imported}
            autoComplete="off"
            spellCheck={false}
            placeholder={t('settings.cloudSync.key.importPlaceholder', 'Paste the base64 key')}
            onChange={(event) => setImported(event.target.value)}
          />
          <Button type="submit" variant="outline" size="sm" disabled={disabled || !imported}>
            <Download />
            {t('settings.cloudSync.key.import', 'Import key')}
          </Button>
        </div>
      </form>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" disabled={disabled} onClick={requestGenerate}>
          <KeyRound />
          {t('settings.cloudSync.key.generate', 'Generate new key')}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          disabled={disabled || !hasRecoveryKey}
          onClick={() => void exportKey()}
        >
          <Eye />
          {t('settings.cloudSync.key.export', 'Export key')}
        </Button>
      </div>
      <CloudSyncKeyRevealDialog revealed={revealed} onHide={() => setRevealed(null)} />
      <CloudSyncConfirmDialog request={confirm} onClose={() => setConfirm(null)} />
    </SettingsGroup>
  )
}
