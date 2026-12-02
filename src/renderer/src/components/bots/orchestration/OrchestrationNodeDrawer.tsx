import { Fragment, useId, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useIntlLocale, useTranslate, type Translate } from '@/i18n/use-translate'
import { uiDateTimeFormat } from '@/i18n/ui-intl-formatters'
import {
  formatOrchestrationKindLabel,
  formatOrchestrationNodeDisplayTitle,
  formatOrchestrationPhaseLabel,
  formatOrchestrationStatusLabel,
  formatRelativeActivityTime
} from './orchestration-canvas-presentation'
import {
  isDispatchNode,
  type OrchestrationDrawerTimelineEntry,
  type OrchestrationNodeDrawerModel,
  type OrchestrationPhaseStepState
} from './orchestration-node-drawer-model'
import { Detail } from '../WorkerActivityRow'

export type OrchestrationNodeDrawerProps = {
  model: OrchestrationNodeDrawerModel
  now: number
  stopping?: boolean
  onAnswer?: () => void
  onOpenTerminal?: () => void
  onMessage?: () => void
  onStop?: () => void
  onClose?: () => void
}

const SECTION = 'mb-1.5 text-2xs font-semibold uppercase tracking-wider text-muted-foreground'
const TIMELINE_TIME: Intl.DateTimeFormatOptions = {
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit'
}

const PHASE_MARK: Record<OrchestrationPhaseStepState, string> = {
  done: '✓',
  cur: '●',
  gate: '!',
  todo: ''
}

function timelineText(entry: OrchestrationDrawerTimelineEntry, t: Translate): string {
  switch (entry.event) {
    case 'started':
      if (entry.relation === 'retry') {
        return t('bots.orchestration.drawer.retryStarted', 'Retry started')
      }
      return entry.relation === 'follow-up'
        ? t('bots.orchestration.drawer.followUpStarted', 'Follow-up started')
        : t('bots.orchestration.drawer.started', 'Started')
    case 'activity':
      return t('bots.orchestration.drawer.lastActivityMark', 'Last activity')
    case 'settled': {
      const outcome =
        entry.outcome === 'completed'
          ? t('bots.orchestration.drawer.outcomeDone', 'Done')
          : entry.outcome === 'failed'
            ? t('bots.orchestration.drawer.outcomeFailed', 'Failed')
            : t('bots.orchestration.drawer.outcomeStopped', 'Stopped')
      return entry.summary ? `${outcome}: ${entry.summary}` : outcome
    }
  }
}

export function OrchestrationNodeDrawer({
  model,
  now,
  stopping = false,
  onAnswer,
  onOpenTerminal,
  onMessage,
  onStop,
  onClose
}: OrchestrationNodeDrawerProps): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const confirmTextId = useId()
  const { node, assignedBy, childCount, phaseRows, timeline, actions } = model
  const [stopStepFor, setStopStepFor] = useState<string | null>(null)
  const stopButtonRef = useRef<HTMLButtonElement | null>(null)
  if (stopStepFor !== null && stopStepFor !== node.id) {
    setStopStepFor(null)
  }

  const dispatch = isDispatchNode(node)
  const title = formatOrchestrationNodeDisplayTitle(node, t)
  const status =
    node.kind === 'chat' && node.aggregates.gate
      ? t('bots.orchestration.phaseGateNote', 'waiting for your approval')
      : formatOrchestrationStatusLabel(node.status, t)
  const asks = node.status === 'asking'
  const question =
    typeof node.pendingQuestion === 'string' && node.pendingQuestion.length > 0
      ? node.pendingQuestion
      : t('bots.orchestration.drawer.questionPending', 'This worker is waiting for your answer.')
  const agentAndModel = [node.agent, node.model].filter(Boolean).join(' · ')
  const lastActivity = formatRelativeActivityTime(node.lastActivityAt, now, t)
  const confirming = dispatch && actions.stop && stopStepFor === node.id
  const clock = uiDateTimeFormat(TIMELINE_TIME, intlLocale)
  const showsActions =
    dispatch && (actions.answer || actions.open || actions.message || actions.stop)

  const cancelStop = (): void => {
    setStopStepFor(null)
    stopButtonRef.current?.focus()
  }

  return (
    <aside
      className="orchestration-drawer scrollbar-sleek relative h-full overflow-y-auto border-l border-border bg-popover p-3.5 text-popover-foreground"
      aria-labelledby="orchestration-drawer-title"
      onKeyDown={(event) => {
        if (event.key !== 'Escape') {
          return
        }
        if (confirming) {
          event.stopPropagation()
          cancelStop()
        } else {
          onClose?.()
        }
      }}
    >
      {onClose ? (
        <Button
          variant="ghost"
          size="icon-xs"
          className="absolute top-2 right-2"
          aria-label={t('bots.orchestration.drawer.close', 'Close')}
          onClick={onClose}
        >
          <X />
        </Button>
      ) : null}
      <h3
        id="orchestration-drawer-title"
        className="pr-6 text-sm leading-snug font-semibold break-words"
      >
        {title}
      </h3>
      <div className="mb-3 text-2xs text-muted-foreground">
        {[formatOrchestrationKindLabel(node.kind, t), node.status !== 'idle' ? status : null]
          .filter(Boolean)
          .join(' · ')}
      </div>

      {asks ? (
        <p className="orchestration-drawer-question mb-3 rounded-md px-2 py-1.5 text-xs break-words">
          <span className="font-semibold" aria-hidden>
            ?{' '}
          </span>
          {question}
        </p>
      ) : null}

      <dl className="mb-3 grid grid-cols-[max-content_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-xs">
        {agentAndModel ? (
          <Detail
            label={t('bots.orchestration.drawer.agent', 'Agent')}
            value={agentAndModel}
            className="font-mono text-2xs"
          />
        ) : null}
        {node.phase ? (
          <Detail
            label={t('bots.orchestration.drawer.phase', 'Phase')}
            value={formatOrchestrationPhaseLabel(node.phase, t)}
          />
        ) : null}
        {node.kind === 'owner' ? null : (
          <Detail
            label={t('bots.orchestration.drawer.assignedBy', 'Assigned by')}
            wrap
            value={
              assignedBy.length > 0
                ? assignedBy.map((ancestor, index) => (
                    <span key={ancestor.id}>
                      {index > 0 ? <span className="text-muted-foreground"> → </span> : null}
                      {formatOrchestrationNodeDisplayTitle(ancestor, t)}
                    </span>
                  ))
                : t('bots.orchestration.drawer.noAssigner', 'Unknown')
            }
          />
        )}
        {node.itemRef ? (
          <Detail label={t('bots.orchestration.drawer.item', 'Item')} value={node.itemRef} wrap />
        ) : null}
        {node.prUrl ? (
          <Detail
            label={t('bots.orchestration.drawer.pr', 'PR')}
            value={
              <Button
                variant="link-quiet"
                size="inlineInherit"
                onClick={() => void window.api.shell.openUrl(node.prUrl ?? '')}
              >
                {node.prUrl}
              </Button>
            }
          />
        ) : null}
        {lastActivity ? (
          <Detail
            label={t('bots.orchestration.drawer.lastActivity', 'Last activity')}
            value={t('bots.orchestration.drawer.ago', '{{time}} ago', { time: lastActivity })}
          />
        ) : null}
        {node.progressNote ? (
          <Detail
            label={t('bots.orchestration.drawer.progress', 'Progress')}
            value={node.progressNote}
            wrap
          />
        ) : null}
        <Detail
          label={t('bots.orchestration.drawer.children', 'Children')}
          value={t('bots.orchestration.drawer.childrenCount', '{{count}} children', {
            count: childCount,
            defaultValue_one: '{{count}} child'
          })}
        />
      </dl>

      {phaseRows ? (
        <>
          <div className={SECTION}>{t('bots.orchestration.drawer.phases', 'Phase')}</div>
          <ol className="mb-3">
            {phaseRows.map((row) => (
              <li
                key={row.phase}
                className="orchestration-drawer-phase grid grid-cols-[16px_minmax(0,1fr)_max-content] items-center gap-1.5 py-0.5 text-2xs"
                data-state={row.state}
              >
                <span
                  className="orchestration-drawer-phase-mark"
                  data-state={row.state}
                  aria-hidden
                >
                  {PHASE_MARK[row.state]}
                </span>
                <span>
                  {formatOrchestrationPhaseLabel(row.phase, t)}
                  {row.state === 'gate'
                    ? ` · ${t('bots.orchestration.drawer.waitingOnYou', 'waiting on you')}`
                    : null}
                </span>
                <span className="text-muted-foreground tabular-nums">
                  {row.workers > 0
                    ? t('bots.orchestration.drawer.phaseWorkers', '{{count}} workers', {
                        count: row.workers,
                        defaultValue_one: '{{count}} worker'
                      })
                    : null}
                </span>
              </li>
            ))}
          </ol>
        </>
      ) : null}

      {timeline && timeline.length > 0 ? (
        <>
          <div className={SECTION}>{t('bots.orchestration.drawer.timeline', 'Timeline')}</div>
          <ol className="orchestration-drawer-timeline mb-3">
            {timeline.map((entry) => (
              <li key={`${entry.event}:${entry.attempt}`} className="mb-1.5 text-xs">
                <div className="text-2xs text-muted-foreground tabular-nums">
                  {entry.at > 0 ? clock.format(entry.at) : ''}
                </div>
                {timelineText(entry, t)}
              </li>
            ))}
          </ol>
        </>
      ) : null}

      {showsActions ? (
        <div
          className="flex flex-wrap items-center gap-1.5"
          role={confirming ? 'group' : undefined}
          aria-describedby={confirming ? confirmTextId : undefined}
        >
          {confirming ? (
            <div key="confirm" className="w-full mb-1">
              <p id={confirmTextId} className="text-xs font-medium">
                {t('bots.orchestration.drawer.stopConfirm', 'Stop {{name}}?', { name: title })}
              </p>
              <p className="text-2xs text-muted-foreground">
                {t(
                  'bots.orchestration.drawer.stopConfirmDetail',
                  'Orca will ask its host to stop this worker where it is.'
                )}
              </p>
            </div>
          ) : null}
          {confirming ? (
            <Button key="cancel" variant="ghost" size="sm" onClick={cancelStop}>
              {t('bots.orchestration.drawer.cancel', 'Cancel')}
            </Button>
          ) : (
            <Fragment key="actions">
              {actions.answer ? (
                <Button variant="default" size="sm" onClick={onAnswer}>
                  {t('bots.orchestration.drawer.answer', 'Answer…')}
                </Button>
              ) : null}
              {actions.open ? (
                <Button variant="outline" size="sm" onClick={onOpenTerminal}>
                  {t('bots.orchestration.drawer.openTerminal', 'Open terminal')}
                </Button>
              ) : null}
              {actions.message ? (
                <Button variant="outline" size="sm" onClick={onMessage}>
                  {t('bots.orchestration.drawer.message', 'Message worker')}
                </Button>
              ) : null}
            </Fragment>
          )}
          {actions.stop ? (
            <Button
              key="stop"
              ref={stopButtonRef}
              variant={confirming ? 'destructive' : 'ghost-destructive'}
              size="sm"
              disabled={stopping}
              onClick={() => {
                if (!confirming) {
                  setStopStepFor(node.id)
                  return
                }
                setStopStepFor(null)
                onStop?.()
              }}
            >
              {t('bots.orchestration.drawer.stop', 'Stop')}
            </Button>
          ) : null}
        </div>
      ) : null}
    </aside>
  )
}
