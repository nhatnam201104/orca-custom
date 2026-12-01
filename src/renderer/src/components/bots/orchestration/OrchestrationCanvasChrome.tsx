import { useReactFlow } from '@xyflow/react'
import { Info, Maximize2, Minus, Plus } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import type {
  OrchestrationFilter,
  OrchestrationStats
} from '../../../../../shared/bots/orchestration-graph-layout'
import { ORCHESTRATION_CANVAS_MIN_ZOOM } from './orchestration-canvas-viewport'

export const FIT_VIEW_OPTIONS = {
  padding: 0.1,
  minZoom: ORCHESTRATION_CANVAS_MIN_ZOOM,
  maxZoom: 1
} as const

export function viewportTransitionDuration(): number {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return 0
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 180
}

export function CanvasHeaderBar({
  filter,
  onSelectFilter,
  legendOpen,
  onToggleLegend,
  legendBarId,
  stats
}: {
  filter: OrchestrationFilter
  onSelectFilter: (nextFilter: OrchestrationFilter) => void
  legendOpen: boolean
  onToggleLegend: () => void
  legendBarId: string
  stats: OrchestrationStats
}): React.JSX.Element {
  const t = useTranslate()
  const filterOptions: readonly { id: OrchestrationFilter; label: string }[] = [
    { id: 'all', label: t('bots.orchestration.filter.all', 'All') },
    { id: 'running', label: t('bots.orchestration.filter.running', 'Running') },
    { id: 'attention', label: t('bots.orchestration.filter.attention', 'Needs attention') }
  ]

  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2 text-xs">
      <span className="mr-1.5 text-sm font-semibold text-foreground">
        {t('bots.orchestration.title', 'Orchestration')}
      </span>
      {filterOptions.map((option) => (
        <button
          key={option.id}
          type="button"
          className="orchestration-chip"
          data-filter={option.id}
          data-active={filter === option.id ? 'true' : undefined}
          aria-pressed={filter === option.id}
          onClick={() => onSelectFilter(option.id)}
        >
          {option.label}
        </button>
      ))}
      <button
        type="button"
        className="orchestration-chip orchestration-legend-toggle inline-flex items-center gap-1"
        data-active={legendOpen ? 'true' : undefined}
        aria-expanded={legendOpen}
        aria-controls={legendBarId}
        onClick={onToggleLegend}
      >
        <Info className="size-3" aria-hidden />
        {t('bots.orchestration.legend.toggle', 'Legend')}
      </button>
      <div className="ml-auto flex flex-wrap gap-3.5 text-muted-foreground tabular-nums">
        <span>
          <b className="text-foreground">{stats.working}</b>{' '}
          {t('bots.orchestration.stats.working', 'running')}
        </span>
        <span>
          <b className="text-foreground">{stats.asking}</b>{' '}
          {t('bots.orchestration.stats.asking', 'waiting on you')}
        </span>
        <span>
          <b className="text-foreground">{stats.failed}</b>{' '}
          {t('bots.orchestration.stats.failed', 'failed')}
        </span>
        <span>
          <b className="text-foreground">{stats.completed}</b>{' '}
          {t('bots.orchestration.stats.completed', 'done')}
        </span>
      </div>
    </div>
  )
}

export function CanvasViewportControls(): React.JSX.Element {
  const t = useTranslate()
  const { zoomIn, zoomOut, fitView } = useReactFlow()
  const zoomInLabel = t('bots.orchestration.zoomIn', 'Zoom in')
  const zoomOutLabel = t('bots.orchestration.zoomOut', 'Zoom out')
  const fitLabel = t('bots.orchestration.fitView', 'Fit view')

  return (
    <div className="absolute bottom-3 left-3 z-10 flex gap-1">
      <button
        type="button"
        className="orchestration-ctrl-btn"
        data-viewport-action="zoom-in"
        title={zoomInLabel}
        aria-label={zoomInLabel}
        onClick={() => void zoomIn({ duration: viewportTransitionDuration() })}
      >
        <Plus className="size-3.5" />
      </button>
      <button
        type="button"
        className="orchestration-ctrl-btn"
        data-viewport-action="zoom-out"
        title={zoomOutLabel}
        aria-label={zoomOutLabel}
        onClick={() => void zoomOut({ duration: viewportTransitionDuration() })}
      >
        <Minus className="size-3.5" />
      </button>
      <button
        type="button"
        className="orchestration-ctrl-btn"
        data-viewport-action="fit"
        title={fitLabel}
        aria-label={fitLabel}
        onClick={() =>
          void fitView({ ...FIT_VIEW_OPTIONS, duration: viewportTransitionDuration() })
        }
      >
        <Maximize2 className="size-3.5" />
      </button>
    </div>
  )
}

export function CanvasLegendBar({ id, open }: { id: string; open: boolean }): React.JSX.Element {
  const t = useTranslate()
  return (
    <div
      id={id}
      className="orchestration-legend-bar flex flex-wrap items-center justify-end gap-x-3.5 gap-y-1 border-t border-border bg-card px-3 py-1.5 text-2xs text-muted-foreground"
      data-open={open ? 'true' : undefined}
    >
      <div className="flex items-center gap-1.5">
        <svg width="26" height="8" aria-hidden>
          <path d="M0 4H26" className="orchestration-edge" data-kind="delegate" />
        </svg>
        <span>{t('bots.orchestration.legend.delegate', 'delegated')}</span>
      </div>
      <div className="flex items-center gap-1.5">
        <svg width="26" height="8" aria-hidden>
          <path d="M0 4H26" className="orchestration-edge" data-kind="live" />
        </svg>
        <span>{t('bots.orchestration.legend.running', 'running')}</span>
      </div>
      <div className="flex items-center gap-1.5">
        <svg width="26" height="8" aria-hidden>
          <path d="M0 4H26" className="orchestration-edge" data-kind="review" />
        </svg>
        <span>{t('bots.orchestration.legend.review', 'review')}</span>
      </div>
      <div className="flex items-center gap-1.5">
        <svg width="26" height="8" aria-hidden>
          <path d="M0 4H26" className="orchestration-edge" data-kind="sub" />
        </svg>
        <span>{t('bots.orchestration.legend.sub', 'model · memory · skill')}</span>
      </div>
    </div>
  )
}
