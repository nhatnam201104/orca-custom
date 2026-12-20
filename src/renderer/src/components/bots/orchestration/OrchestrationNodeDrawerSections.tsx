import { Button } from '@/components/ui/button'
import type { Translate } from '@/i18n/use-translate'
import { uiDateTimeFormat } from '@/i18n/ui-intl-formatters'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'
import type { OrchestrationGraphNode } from '../../../../../shared/bots/orchestration-graph-model'
import {
  formatOrchestrationNodeDisplayTitle,
  formatOrchestrationPhaseLabel,
  formatRelativeActivityTime
} from './orchestration-canvas-presentation'
import {
  isDispatchNode,
  type OrchestrationDrawerPhaseRow,
  type OrchestrationDrawerTimelineEntry,
  type OrchestrationNodeDrawerModel,
  type OrchestrationPhaseStepState
} from './orchestration-node-drawer-model'
import { Detail } from '../WorkerActivityRow'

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

function DrawerQuestionBanner({
  node,
  dispatch,
  t
}: {
  node: OrchestrationGraphNode
  dispatch: boolean
  t: Translate
}): React.JSX.Element | null {
  if (node.status !== 'asking') {
    return null
  }
  if (dispatch) {
    const question =
      typeof node.pendingQuestion === 'string' && node.pendingQuestion.length > 0
        ? node.pendingQuestion
        : t('bots.orchestration.drawer.questionPending', 'This worker is waiting for your answer.')
    return (
      <p className="orchestration-drawer-question mb-3 rounded-md px-2 py-1.5 text-xs break-words">
        <span className="font-semibold" aria-hidden>
          ?{' '}
        </span>
        {question}
      </p>
    )
  }
  if (node.kind === 'chat') {
    return (
      <p className="orchestration-drawer-question mb-3 rounded-md px-2 py-1.5 text-xs break-words">
        {t('bots.orchestration.drawer.chatWaiting', 'This chat is waiting for you')}
      </p>
    )
  }
  return null
}

function AssignedByValue({
  assignedBy,
  t
}: {
  assignedBy: readonly OrchestrationGraphNode[]
  t: Translate
}): React.JSX.Element | string {
  if (assignedBy.length === 0) {
    return t('bots.orchestration.drawer.noAssigner', 'Unknown')
  }
  return (
    <>
      {assignedBy.map((ancestor, index) => (
        <span key={ancestor.id}>
          {index > 0 ? <span className="text-muted-foreground"> → </span> : null}
          {formatOrchestrationNodeDisplayTitle(ancestor, t)}
        </span>
      ))}
    </>
  )
}

function DrawerWorkDetails({
  node,
  now,
  t
}: {
  node: OrchestrationGraphNode
  now: number
  t: Translate
}): React.JSX.Element {
  const lastActivity = formatRelativeActivityTime(node.lastActivityAt, now, t)
  return (
    <>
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
              onClick={(event) => {
                openAppHttpLink(node.prUrl ?? '', { event })
              }}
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
    </>
  )
}

function DrawerMetadataList({
  node,
  assignedBy,
  childCount,
  now,
  t
}: {
  node: OrchestrationGraphNode
  assignedBy: readonly OrchestrationGraphNode[]
  childCount: number
  now: number
  t: Translate
}): React.JSX.Element {
  const agentAndModel = [node.agent, node.model].filter(Boolean).join(' · ')
  return (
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
          value={<AssignedByValue assignedBy={assignedBy} t={t} />}
        />
      )}
      <DrawerWorkDetails node={node} now={now} t={t} />
      <Detail
        label={t('bots.orchestration.drawer.children', 'Children')}
        value={t('bots.orchestration.drawer.childrenCount', '{{count}} children', {
          count: childCount,
          defaultValue_one: '{{count}} child'
        })}
      />
    </dl>
  )
}

function DrawerPhaseList({
  phaseRows,
  t
}: {
  phaseRows: readonly OrchestrationDrawerPhaseRow[]
  t: Translate
}): React.JSX.Element {
  return (
    <>
      <div className={SECTION}>{t('bots.orchestration.drawer.phases', 'Phase')}</div>
      <ol className="mb-3">
        {phaseRows.map((row) => (
          <li
            key={row.phase}
            className="orchestration-drawer-phase grid grid-cols-[16px_minmax(0,1fr)_max-content] items-center gap-1.5 py-0.5 text-2xs"
            data-state={row.state}
          >
            <span className="orchestration-drawer-phase-mark" data-state={row.state} aria-hidden>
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
  )
}

function DrawerTimeline({
  timeline,
  intlLocale,
  t
}: {
  timeline: readonly OrchestrationDrawerTimelineEntry[]
  intlLocale: string
  t: Translate
}): React.JSX.Element {
  const clock = uiDateTimeFormat(TIMELINE_TIME, intlLocale)
  return (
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
  )
}

export function OrchestrationNodeDrawerBody({
  model,
  now,
  intlLocale,
  t
}: {
  model: OrchestrationNodeDrawerModel
  now: number
  intlLocale: string
  t: Translate
}): React.JSX.Element {
  const { node, assignedBy, childCount, phaseRows, timeline } = model
  return (
    <>
      <DrawerQuestionBanner node={node} dispatch={isDispatchNode(node)} t={t} />
      <DrawerMetadataList
        node={node}
        assignedBy={assignedBy}
        childCount={childCount}
        now={now}
        t={t}
      />
      {phaseRows ? <DrawerPhaseList phaseRows={phaseRows} t={t} /> : null}
      {timeline && timeline.length > 0 ? (
        <DrawerTimeline timeline={timeline} intlLocale={intlLocale} t={t} />
      ) : null}
    </>
  )
}
