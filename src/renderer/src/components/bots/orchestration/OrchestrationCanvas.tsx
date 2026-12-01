import { useCallback, useMemo, useState } from 'react'
import {
  Background,
  BackgroundVariant,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type EdgeTypes,
  type NodeTypes
} from '@xyflow/react'
import { Maximize2, Minus, Plus } from 'lucide-react'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import { useNow } from '@/lib/window-activity/use-now'
import {
  computeOrchestrationStats,
  computeSubtreeFilterMatches,
  getDefaultCollapsedNodeIds,
  layoutOrchestrationGraph,
  type OrchestrationFilter
} from '../../../../../shared/bots/orchestration-graph-layout'
import type { OrchestrationGraph } from '../../../../../shared/bots/orchestration-graph-model'
import { buildOrchestrationFlowElements } from './orchestration-canvas-flow'
import {
  buildDefaultBotSubNodes,
  type OrchestrationBotSubNode
} from './orchestration-canvas-presentation'
import { OrchestrationCanvasEdge } from './OrchestrationCanvasEdge'
import {
  OrchestrationFlowNode,
  OrchestrationFoldContext,
  OrchestrationSubFlowNode
} from './OrchestrationCanvasNodes'

const NODE_TYPES: NodeTypes = {
  orchestrationNode: OrchestrationFlowNode,
  orchestrationSubNode: OrchestrationSubFlowNode
}

const EDGE_TYPES: EdgeTypes = {
  orchestrationEdge: OrchestrationCanvasEdge
}

const FIT_VIEW_OPTIONS = {
  padding: 0.12,
  minZoom: 0.45,
  maxZoom: 1
} as const

export type OrchestrationCanvasProps = {
  graph: OrchestrationGraph
  botSubs?: ReadonlyMap<string, readonly OrchestrationBotSubNode[]>
  botSubtitles?: ReadonlyMap<string, string>
  chatNotes?: ReadonlyMap<string, string>
  selectedNodeId?: string | null
  defaultSelectedNodeId?: string | null
  onSelectNode?: (nodeId: string | null) => void
  filter?: OrchestrationFilter
  defaultFilter?: OrchestrationFilter
  onFilterChange?: (filter: OrchestrationFilter) => void
  now?: number
  className?: string
}

function CanvasViewportControls(): React.JSX.Element {
  const t = useTranslate()
  const { zoomIn, zoomOut, fitView } = useReactFlow()
  const zoomInLabel = t('bots.orchestration.zoomIn', 'Phóng to')
  const zoomOutLabel = t('bots.orchestration.zoomOut', 'Thu nhỏ')
  const fitLabel = t('bots.orchestration.fitView', 'Vừa khung')

  return (
    <div className="absolute bottom-3 left-3 z-10 flex gap-1">
      <button
        type="button"
        className="orchestration-ctrl-btn"
        title={zoomInLabel}
        aria-label={zoomInLabel}
        onClick={() => void zoomIn({ duration: 150 })}
      >
        <Plus className="size-3.5" />
      </button>
      <button
        type="button"
        className="orchestration-ctrl-btn"
        title={zoomOutLabel}
        aria-label={zoomOutLabel}
        onClick={() => void zoomOut({ duration: 150 })}
      >
        <Minus className="size-3.5" />
      </button>
      <button
        type="button"
        className="orchestration-ctrl-btn"
        title={fitLabel}
        aria-label={fitLabel}
        onClick={() => void fitView({ ...FIT_VIEW_OPTIONS, duration: 150 })}
      >
        <Maximize2 className="size-3.5" />
      </button>
    </div>
  )
}

function CanvasLegend(): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="pointer-events-none absolute right-3 bottom-3 z-10 flex flex-wrap items-center gap-3 rounded-md border border-border bg-card/95 px-2.5 py-1.5 text-2xs text-muted-foreground">
      <div className="flex items-center gap-1.5">
        <svg width="26" height="8" aria-hidden>
          <path d="M0 4H26" className="orchestration-edge" data-kind="delegate" />
        </svg>
        <span>{t('bots.orchestration.legend.delegate', 'giao việc')}</span>
      </div>
      <div className="flex items-center gap-1.5">
        <svg width="26" height="8" aria-hidden>
          <path d="M0 4H26" className="orchestration-edge" data-kind="live" />
        </svg>
        <span>{t('bots.orchestration.legend.running', 'đang chạy')}</span>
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

function OrchestrationCanvasInner({
  graph,
  botSubs,
  botSubtitles,
  chatNotes,
  selectedNodeId: controlledSelectedNodeId,
  defaultSelectedNodeId = null,
  onSelectNode,
  filter: controlledFilter,
  defaultFilter = 'all',
  onFilterChange,
  now: providedNow,
  className
}: OrchestrationCanvasProps): React.JSX.Element {
  const t = useTranslate()
  const [internalSelectedId, setInternalSelectedId] = useState<string | null>(defaultSelectedNodeId)
  const [internalFilter, setInternalFilter] = useState<OrchestrationFilter>(defaultFilter)
  const [foldOverrides, setFoldOverrides] = useState<ReadonlyMap<string, boolean>>(() => new Map())

  const selectedNodeId =
    controlledSelectedNodeId !== undefined ? controlledSelectedNodeId : internalSelectedId
  const filter = controlledFilter !== undefined ? controlledFilter : internalFilter
  const liveNow = useNow(15_000, providedNow === undefined)
  const now = providedNow ?? liveNow

  const setSelectedId = useCallback(
    (nextId: string | null): void => {
      if (controlledSelectedNodeId === undefined) {
        setInternalSelectedId(nextId)
      }
      onSelectNode?.(nextId)
    },
    [controlledSelectedNodeId, onSelectNode]
  )

  const setFilter = useCallback(
    (nextFilter: OrchestrationFilter): void => {
      if (controlledFilter === undefined) {
        setInternalFilter(nextFilter)
      }
      onFilterChange?.(nextFilter)
    },
    [controlledFilter, onFilterChange]
  )

  const defaultCollapsed = useMemo(() => getDefaultCollapsedNodeIds(graph), [graph])
  const collapsedIds = useMemo(() => {
    const next = new Set(defaultCollapsed)
    for (const [id, folded] of foldOverrides) {
      if (folded) {
        next.add(id)
      } else {
        next.delete(id)
      }
    }
    return next
  }, [defaultCollapsed, foldOverrides])

  const toggleFold = useCallback(
    (nodeId: string): void => {
      setFoldOverrides((current) => {
        const currentlyFolded = current.has(nodeId)
          ? (current.get(nodeId) ?? false)
          : defaultCollapsed.has(nodeId)
        const next = new Map(current)
        next.set(nodeId, !currentlyFolded)
        return next
      })
    },
    [defaultCollapsed]
  )

  const resolvedBotSubs = useMemo(() => {
    const map = new Map<string, readonly OrchestrationBotSubNode[]>()
    for (const node of graph.nodes) {
      if (node.kind === 'bot') {
        const custom = botSubs?.get(node.id)
        map.set(node.id, custom ?? buildDefaultBotSubNodes(node.id, node.agent, node.model, t))
      }
    }
    return map
  }, [graph.nodes, botSubs, t])

  const botSubCounts = useMemo(() => {
    const counts = new Map<string, number>()
    for (const [id, subs] of resolvedBotSubs) {
      counts.set(id, subs.length)
    }
    return counts
  }, [resolvedBotSubs])

  const layout = useMemo(
    () => layoutOrchestrationGraph(graph, { collapsedIds, botSubCounts }),
    [graph, collapsedIds, botSubCounts]
  )

  const filterMatches = useMemo(() => computeSubtreeFilterMatches(graph, filter), [graph, filter])
  const stats = useMemo(() => computeOrchestrationStats(graph), [graph])

  const { flowNodes, flowEdges } = useMemo(
    () =>
      buildOrchestrationFlowElements({
        layout,
        filter,
        filterMatches,
        resolvedBotSubs,
        collapsedIds,
        selectedNodeId,
        botSubtitles,
        chatNotes,
        now
      }),
    [
      layout,
      filter,
      filterMatches,
      resolvedBotSubs,
      collapsedIds,
      selectedNodeId,
      botSubtitles,
      chatNotes,
      now
    ]
  )

  const filterOptions: readonly { id: OrchestrationFilter; label: string }[] = [
    { id: 'all', label: t('bots.orchestration.filter.all', 'Tất cả') },
    { id: 'running', label: t('bots.orchestration.filter.running', 'Đang chạy') },
    { id: 'attention', label: t('bots.orchestration.filter.attention', 'Cần chú ý') }
  ]

  return (
    <div
      className={cn(
        'orchestration-canvas flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-border bg-card',
        className
      )}
    >
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2 text-xs">
        <span className="mr-1.5 text-sm font-semibold text-foreground">
          {t('bots.orchestration.title', 'Điều phối')}
        </span>
        {filterOptions.map((option) => (
          <button
            key={option.id}
            type="button"
            className="orchestration-chip"
            data-active={filter === option.id ? 'true' : undefined}
            aria-pressed={filter === option.id}
            onClick={() => setFilter(option.id)}
          >
            {option.label}
          </button>
        ))}
        <div className="ml-auto flex flex-wrap gap-3.5 text-muted-foreground tabular-nums">
          <span>
            <b className="text-foreground">{stats.working}</b>{' '}
            {t('bots.orchestration.stats.working', 'đang chạy')}
          </span>
          <span>
            <b className="text-foreground">{stats.asking}</b>{' '}
            {t('bots.orchestration.stats.asking', 'chờ bạn')}
          </span>
          <span>
            <b className="text-foreground">{stats.failed}</b>{' '}
            {t('bots.orchestration.stats.failed', 'lỗi')}
          </span>
          <span>
            <b className="text-foreground">{stats.completed}</b>{' '}
            {t('bots.orchestration.stats.completed', 'xong')}
          </span>
        </div>
      </div>

      <div className="relative min-h-0 flex-1 overflow-hidden bg-background">
        <OrchestrationFoldContext.Provider value={toggleFold}>
          <ReactFlow
            nodes={flowNodes}
            edges={flowEdges}
            nodeTypes={NODE_TYPES}
            edgeTypes={EDGE_TYPES}
            nodesDraggable={false}
            nodesConnectable={false}
            elementsSelectable={false}
            panOnDrag
            zoomOnScroll
            minZoom={0.3}
            maxZoom={2.2}
            fitView
            fitViewOptions={FIT_VIEW_OPTIONS}
            proOptions={{ hideAttribution: true }}
            onNodeClick={(_event, flowNode) => {
              if (flowNode.type === 'orchestrationNode') {
                setSelectedId(flowNode.id)
              }
            }}
            onPaneClick={() => setSelectedId(null)}
          >
            <Background variant={BackgroundVariant.Dots} gap={20} size={1} />
            <CanvasViewportControls />
          </ReactFlow>
        </OrchestrationFoldContext.Provider>
        <CanvasLegend />
      </div>
    </div>
  )
}

export function OrchestrationCanvas(props: OrchestrationCanvasProps): React.JSX.Element {
  return (
    <ReactFlowProvider>
      <OrchestrationCanvasInner {...props} />
    </ReactFlowProvider>
  )
}
