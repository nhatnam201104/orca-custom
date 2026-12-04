import { useState } from 'react'
import { Check, Copy, EyeOff } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { useTranslate } from '@/i18n/use-translate'
import type { CloudSyncRecoveryKeyExport } from '../../../../../shared/cloud-sync/cloud-sync-ipc-types'

/** Shows a recovery key once, on request, with Copy; Hide drops it from memory. */
export function CloudSyncKeyRevealDialog({
  revealed,
  onHide
}: {
  revealed: CloudSyncRecoveryKeyExport | null
  onHide: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [copied, setCopied] = useState(false)
  const hide = () => {
    setCopied(false)
    onHide()
  }
  const copy = () => {
    if (revealed) {
      void window.api.ui.writeClipboardText(revealed.recoveryKeyB64).then(() => setCopied(true))
    }
  }
  return (
    <Dialog open={revealed !== null} onOpenChange={(open) => !open && hide()}>
      <DialogContent surface="security">
        <DialogHeader>
          <DialogTitle>{t('settings.cloudSync.key.revealTitle', 'Your recovery key')}</DialogTitle>
          <DialogDescription>
            {t(
              'settings.cloudSync.key.revealDescription',
              'Anyone with this key and your Supabase sign-in can read your synced files. Store it in a password manager, then hide it.'
            )}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">
            {t('settings.cloudSync.key.fingerprint', 'Fingerprint')}{' '}
            <span className="font-mono text-foreground">{revealed?.fingerprint}</span>
          </p>
          <code
            data-testid="cloud-sync-revealed-key"
            className="block select-all break-all rounded-md border border-border bg-muted/40 px-3 py-2 font-mono text-sm"
          >
            {revealed?.recoveryKeyB64}
          </code>
        </div>
        <DialogFooter>
          <Button variant="ghost" size="sm" onClick={hide}>
            <EyeOff />
            {t('settings.cloudSync.key.hide', 'Hide key')}
          </Button>
          <Button size="sm" onClick={copy}>
            {copied ? <Check /> : <Copy />}
            {copied
              ? t('settings.cloudSync.key.copied', 'Copied')
              : t('settings.cloudSync.key.copy', 'Copy key')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
