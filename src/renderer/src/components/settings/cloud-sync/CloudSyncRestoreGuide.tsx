import { CircleCheck, Circle, CloudDownload } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { CloudSyncController } from './use-cloud-sync-controller'

type Step = { readonly id: string; readonly label: string; readonly done: boolean }

/** Shown while this computer has no bots: the four steps that bring them back from Cloud Sync. */
export function CloudSyncRestoreGuide({
  controller
}: {
  controller: CloudSyncController
}): React.JSX.Element | null {
  const t = useTranslate()
  const { status, restorePreview, restoreResult } = controller
  if (status === null || (status.localBotCount > 0 && restoreResult === null)) {
    return null
  }
  const steps: Step[] = [
    {
      id: 'sign-in',
      label: t('settings.cloudSync.guide.signIn', 'Sign in to Supabase'),
      done: status.signedIn
    },
    {
      id: 'key',
      label: t('settings.cloudSync.guide.key', 'Import your recovery key'),
      done: status.vault.hasRecoveryKey
    },
    {
      id: 'preview',
      label: t('settings.cloudSync.guide.preview', 'Preview the restore'),
      done: restorePreview !== null || restoreResult !== null
    },
    {
      id: 'apply',
      label: t('settings.cloudSync.guide.apply', 'Apply it'),
      done: restoreResult !== null
    }
  ]
  const current = steps.find((step) => !step.done)?.id
  return (
    <section
      aria-labelledby="cloud-sync-guide-title"
      data-testid="cloud-sync-restore-guide"
      className="space-y-3 rounded-xl border border-border bg-card/50 px-5 py-4"
    >
      <div className="flex items-start gap-3">
        <CloudDownload className="mt-0.5 size-5 shrink-0 text-muted-foreground" />
        <div className="space-y-1">
          <h3 id="cloud-sync-guide-title" className="text-settings-heading font-semibold">
            {t('settings.cloudSync.guide.title', 'Set up this computer from Cloud Sync')}
          </h3>
          <p className="text-settings-detail text-muted-foreground">
            {t(
              'settings.cloudSync.guide.description',
              'No bots are on this computer yet. Restore your bots, groups and skills in four steps; nothing on this computer is overwritten without a snapshot you can undo.'
            )}
          </p>
        </div>
      </div>
      <ol className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-4">
        {steps.map((step, index) => (
          <li
            key={step.id}
            aria-current={step.id === current ? 'step' : undefined}
            className={cn(
              'flex items-center gap-2 rounded-md border px-3 py-2 text-sm',
              step.id === current ? 'border-foreground/40 bg-accent' : 'border-border',
              step.done ? 'text-muted-foreground' : 'text-foreground'
            )}
          >
            {step.done ? (
              <CircleCheck className="size-4 shrink-0 text-status-success" />
            ) : (
              <Circle className="size-4 shrink-0" />
            )}
            <span className="tabular-nums">{index + 1}.</span>
            <span className="min-w-0 truncate">{step.label}</span>
          </li>
        ))}
      </ol>
    </section>
  )
}
