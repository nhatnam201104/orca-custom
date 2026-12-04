import { useState } from 'react'
import { CircleCheck } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { useTranslate } from '@/i18n/use-translate'
import type { BotConflictResolution } from '../../../../../shared/cloud-sync/cloud-sync-bot-groups-schema'
import type { CloudSyncRestoreResult } from '../../../../../shared/cloud-sync/cloud-sync-ipc-types'
import type { CloudSyncController } from './use-cloud-sync-controller'

type Conflict = {
  readonly kind: 'bot' | 'group'
  readonly key: string
  readonly incoming: string
  readonly existing: string
  readonly byId: boolean
}

function conflictsOf(result: CloudSyncRestoreResult): Conflict[] {
  const { bots, groups } = result.registration
  return [
    ...bots.conflicts.map((conflict) => ({
      kind: 'bot' as const,
      key: conflict.folder,
      incoming: conflict.incomingName,
      existing: conflict.existingBotName,
      byId: conflict.kind === 'id_conflict'
    })),
    ...groups.conflicts.map((conflict) => ({
      kind: 'group' as const,
      key: conflict.incomingId,
      incoming: conflict.incomingName,
      existing: conflict.existingGroupName,
      byId: conflict.kind === 'id_conflict'
    }))
  ]
}

/** What the restore wrote and registered, and a choice for each bot or group that clashed. */
export function CloudSyncRestoreResultPanel({
  controller,
  result
}: {
  controller: CloudSyncController
  result: CloudSyncRestoreResult
}): React.JSX.Element {
  const t = useTranslate()
  const [choices, setChoices] = useState<Record<string, BotConflictResolution>>({})
  const { bots, groups } = result.registration
  const conflicts = conflictsOf(result)
  const choiceOf = (conflict: Conflict): BotConflictResolution =>
    choices[`${conflict.kind}:${conflict.key}`] ?? 'skip'
  const resolutionsFor = (kind: Conflict['kind']) =>
    Object.fromEntries(conflicts.filter((c) => c.kind === kind).map((c) => [c.key, choiceOf(c)]))

  return (
    <section
      role="status"
      data-testid="cloud-sync-restore-result"
      className="space-y-3 rounded-md border border-border px-4 py-3"
    >
      <p className="flex items-center gap-2 text-sm">
        <CircleCheck className="size-4 text-status-success" />
        {t(
          'settings.cloudSync.result.summary',
          'Restored {{files}} files; registered {{bots}} bots and {{groups}} groups.',
          {
            files: result.filesWritten,
            bots: bots.registered.length,
            groups: groups.restored.length
          }
        )}
      </p>
      {result.snapshotName ? (
        <p className="text-xs text-muted-foreground">
          {t('settings.cloudSync.result.snapshot', 'Undo snapshot: {{name}}', {
            name: result.snapshotName
          })}
        </p>
      ) : null}
      {[
        ...bots.skipped.map((s) => `${s.folder}: ${s.reason}`),
        ...groups.skipped.map((s) => `${s.name}: ${s.reason}`)
      ].map((line) => (
        <p key={line} className="text-xs text-muted-foreground">
          {t('settings.cloudSync.result.skipped', 'Skipped {{line}}', { line })}
        </p>
      ))}
      {conflicts.length > 0 ? (
        <div className="space-y-3" data-testid="cloud-sync-conflicts">
          <p className="text-sm font-medium">
            {t(
              'settings.cloudSync.result.conflictsTitle',
              'These already exist here. Nothing was overwritten; choose what to do with each.'
            )}
          </p>
          {conflicts.map((conflict) => {
            const id = `${conflict.kind}:${conflict.key}`
            return (
              <div key={id} className="space-y-2 border-t border-border pt-2">
                <p className="text-sm">
                  {conflict.kind === 'bot'
                    ? t(
                        'settings.cloudSync.result.botConflict',
                        'Bot “{{incoming}}” clashes with “{{existing}}”',
                        conflict
                      )
                    : t(
                        'settings.cloudSync.result.groupConflict',
                        'Group “{{incoming}}” clashes with “{{existing}}”',
                        conflict
                      )}
                  <span className="ml-1 text-xs text-muted-foreground">
                    {conflict.byId
                      ? t('settings.cloudSync.result.sameId', '(same id)')
                      : t('settings.cloudSync.result.sameName', '(same name)')}
                  </span>
                </p>
                <RadioGroup
                  layout="inline"
                  aria-label={conflict.incoming}
                  value={choiceOf(conflict)}
                  onValueChange={(value) =>
                    setChoices({ ...choices, [id]: value === 'rename' ? 'rename' : 'skip' })
                  }
                >
                  {(['skip', 'rename'] as const).map((value) => (
                    <div key={value} className="flex items-center gap-2">
                      <RadioGroupItem id={`${id}:${value}`} value={value} />
                      <Label htmlFor={`${id}:${value}`} variant="control">
                        {value === 'skip'
                          ? t('settings.cloudSync.result.skip', 'Skip — keep local')
                          : t('settings.cloudSync.result.rename', 'Rename incoming')}
                      </Label>
                    </div>
                  ))}
                </RadioGroup>
              </div>
            )
          })}
          <Button
            size="sm"
            disabled={controller.busy !== null}
            onClick={() =>
              void controller.reconcile({
                bots: resolutionsFor('bot'),
                groups: resolutionsFor('group')
              })
            }
          >
            {t('settings.cloudSync.result.applyChoices', 'Apply choices')}
          </Button>
        </div>
      ) : null}
    </section>
  )
}
