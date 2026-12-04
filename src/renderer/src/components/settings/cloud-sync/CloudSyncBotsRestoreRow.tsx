import { CloudDownload } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { useTranslate } from '@/i18n/use-translate'
import { useHostBots } from '@/lib/bot-catalog'
import { useAppStore } from '@/store'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../shared/execution-host/execution-host'
import { SettingsRow } from '../form-controls/SettingsFormControls'

/** Settings › Bots entry into Cloud Sync; the primary action while this computer has no bots. */
export function CloudSyncBotsRestoreRow(): React.JSX.Element | null {
  const t = useTranslate()
  const localBots = useHostBots(LOCAL_EXECUTION_HOST_ID)
  if (isWebClientLocation()) {
    return null
  }
  const empty = localBots.length === 0
  return (
    <SettingsRow
      label={t('settings.cloudSync.bots.restoreLabel', 'Restore bots from Cloud Sync')}
      description={
        empty
          ? t(
              'settings.cloudSync.bots.restoreEmpty',
              'No bots on this computer yet. Bring back your bots, their memory, groups and skills from your encrypted Cloud Sync backup.'
            )
          : t(
              'settings.cloudSync.bots.restoreDescription',
              'Back up or restore bots, their memory and skills with Cloud Sync.'
            )
      }
      control={
        <Button
          size="sm"
          variant={empty ? 'default' : 'outline'}
          onClick={() =>
            useAppStore.getState().openSettingsTarget({ pane: 'cloud-sync', repoId: null })
          }
        >
          <CloudDownload />
          {t('settings.cloudSync.bots.open', 'Open Cloud Sync')}
        </Button>
      }
    />
  )
}
