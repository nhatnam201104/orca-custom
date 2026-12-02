import '@xyflow/react/dist/style.css'
import '../../../assets/orchestration-canvas.css'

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
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import { useNow } from '@/lib/window-activity/use-now'
import {
  computeOrchestrationStats,
  computeSubtreeFilterMatches,
  getDefaultCollapsedNodeIds,
  isBigOrchestrationGraph,
  layoutOrchestrationGraph,
  type OrchestrationFilter
} from '../../../../../shared/bots/orchestration-graph-layout'
import type { OrchestrationGraph } from '../../../../../shared/bots/orchestration-graph-model'
import { buildOrchestrationFlowElements } from './orchestration-canvas-flow'
import {
  buildDefaultBotSubNodes,
  type OrchestrationBotSubNode
} from './orchestration-canvas-presentation'
import {
  computeInitialOrchestrationViewport,
  drawerObstruction,
  ORCHESTRATION_CANVAS_MAX_ZOOM,
  ORCHESTRATION_CANVAS_MIN_ZOOM,
  type OrchestrationViewportTarget
} from './orchestration-canvas-viewport'
import { useOrchestrationPaneSize } from './orchestration-canvas-pane-size'
import {
  scheduleViewportReveal,
  useOrchestrationDrawerFocus,
  type OrchestrationDrawerControls
} from './orchestration-canvas-drawer-focus'
import {
  computeSelectionRevealViewport,
  computeUnfoldRevealViewport
} from './orchestration-canvas-reveal-viewport'
import {
  CanvasHeaderBar,
  CanvasLegendBar,
  CanvasViewportControls,
  viewportTransitionDuration
} from './OrchestrationCanvasChrome'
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

export type { OrchestrationDrawerControls }

export type OrchestrationCanvasDrawer = {
  width: number
  content: React.ReactNode | ((controls: OrchestrationDrawerControls) => React.ReactNode)
}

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
  drawer?: OrchestrationCanvasDrawer | null
}

function buildCollapsedNodeIdSet(
  defaultCollapsed: ReadonlySet<string>,
  foldOverrides: ReadonlyMap<string, boolean>
): Set<string> {
  const next = new Set(defaultCollapsed)
  for (const [id, folded] of foldOverrides) {
    if (folded) {
      next.add(id)
    } else {
      next.delete(id)
    }
  }
  return next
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
  className,
  drawer = null
}: OrchestrationCanvasProps): React.JSX.Element {
  const t = useTranslate()
  const { getViewport, setViewport } = useReactFlow()
  const { paneRef, paneElement, paneSize } = useOrchestrationPaneSize()
  const [internalSelectedId, setInternalSelectedId] = useState<string | null>(defaultSelectedNodeId)
  const [internalFilter, setInternalFilter] = useState<OrchestrationFilter>(defaultFilter)
  const [foldOverrides, setFoldOverrides] = useState<ReadonlyMap<string, boolean>>(() => new Map())
  const [legendOpen, setLegendOpen] = useState(false)

  const rawSelectedNodeId =
    controlledSelectedNodeId !== undefined ? controlledSelectedNodeId : internalSelectedId
  const hasSelectedNode = useMemo(
    () => rawSelectedNodeId !== null && graph.nodes.some((node) => node.id === rawSelectedNodeId),
    [graph.nodes, rawSelectedNodeId]
  )
  if (controlledSelectedNodeId === undefined && internalSelectedId !== null && !hasSelectedNode) {
    setInternalSelectedId(null)
  }
  const selectedNodeId = hasSelectedNode ? rawSelectedNodeId : null
  const filter = controlledFilter !== undefined ? controlledFilter : internalFilter
  const liveNow = useNow(15_000, providedNow === undefined)
  const now = providedNow ?? liveNow
  const drawerWidth = drawer?.width ?? 0

  const defaultCollapsed = useMemo(() => getDefaultCollapsedNodeIds(graph), [graph])
  const bigGraph = useMemo(() => isBigOrchestrationGraph(graph), [graph])
  const collapsedIds = useMemo(
    () => buildCollapsedNodeIdSet(defaultCollapsed, foldOverrides),
    [defaultCollapsed, foldOverrides]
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

  const defaultViewport = useMemo<OrchestrationViewportTarget>(
    () =>
      (paneSize &&
        computeInitialOrchestrationViewport({
          layout,
          botSubCounts,
          paneWidth: paneSize.width,
          paneHeight: paneSize.height,
          bigGraph,
          focusNodeId: selectedNodeId,
          obstructedRight:
            selectedNodeId !== null ? drawerObstruction(drawerWidth, paneSize.width) : 0
        })) ?? { x: 0, y: 0, zoom: 1 },
    [paneSize, layout, botSubCounts, bigGraph, selectedNodeId, drawerWidth]
  )

  const revealNodes = useCallback(
    (target: OrchestrationViewportTarget | null, onSettled?: () => void): void => {
      scheduleViewportReveal(setViewport, target, viewportTransitionDuration(), onSettled)
    },
    [setViewport]
  )

  const setSelectedId = useCallback(
    (nextId: string | null, onRevealSettled?: () => void): OrchestrationViewportTarget | null => {
      if (controlledSelectedNodeId === undefined) {
        setInternalSelectedId(nextId)
      }
      onSelectNode?.(nextId)
      const pane = paneElement()
      if (!pane || pane.clientWidth <= 0 || pane.clientHeight <= 0) {
        onRevealSettled?.()
        return null
      }
      const target = computeSelectionRevealViewport({
        nodeId: nextId,
        drawerWidth,
        layout,
        botSubCounts,
        currentViewport: getViewport(),
        paneWidth: pane.clientWidth,
        paneHeight: pane.clientHeight
      })
      revealNodes(target, onRevealSettled)
      return target
    },
    [
      controlledSelectedNodeId,
      onSelectNode,
      paneElement,
      revealNodes,
      layout,
      botSubCounts,
      getViewport,
      drawerWidth
    ]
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

  const toggleFold = useCallback(
    (nodeId: string): void => {
      const currentlyFolded = foldOverrides.has(nodeId)
        ? (foldOverrides.get(nodeId) ?? false)
        : defaultCollapsed.has(nodeId)
      const nextFolded = !currentlyFolded
      const nextOverrides = new Map(foldOverrides)
      nextOverrides.set(nodeId, nextFolded)
      setFoldOverrides(nextOverrides)

      if (nextFolded) {
        return
      }
      const pane = paneElement()
      if (!pane || pane.clientWidth <= 0 || pane.clientHeight <= 0) {
        return
      }
      const nextCollapsed = buildCollapsedNodeIdSet(defaultCollapsed, nextOverrides)
      const nextLayout = layoutOrchestrationGraph(graph, {
        collapsedIds: nextCollapsed,
        botSubCounts
      })
      revealNodes(
        computeUnfoldRevealViewport({
          nodeId,
          layout: nextLayout,
          botSubCounts,
          currentViewport: getViewport(),
          paneWidth: pane.clientWidth,
          paneHeight: pane.clientHeight,
          obstructedRight:
            selectedNodeId !== null ? drawerObstruction(drawerWidth, pane.clientWidth) : 0
        })
      )
    },
    [
      graph,
      botSubCounts,
      defaultCollapsed,
      foldOverrides,
      getViewport,
      paneElement,
      revealNodes,
      selectedNodeId,
      drawerWidth
    ]
  )

  const filterMatches = useMemo(() => computeSubtreeFilterMatches(graph, filter), [graph, filter])
  const stats = useMemo(() => computeOrchestrationStats(graph), [graph])

  const { flowNodes, flowEdges } = useMemo(
    () =>
      buildOrchestrationFlowElements({
        graph,
        layout,
        filter,
        filterMatches,
        resolvedBotSubs,
        collapsedIds,
        selectedNodeId,
        botSubtitles,
        chatNotes,
        now,
        t
      }),
    [
      graph,
      layout,
      filter,
      filterMatches,
      resolvedBotSubs,
      collapsedIds,
      selectedNodeId,
      botSubtitles,
      chatNotes,
      now,
      t
    ]
  )

  const { drawerControls, drawerHostRef, handlePaneKeyDown } = useOrchestrationDrawerFocus({
    paneElement,
    layout,
    selectedNodeId,
    setSelectedId
  })

  const drawerContent =
    selectedNodeId !== null && drawer
      ? typeof drawer.content === 'function'
        ? drawer.content(drawerControls)
        : drawer.content
      : null
  const showDrawerHost =
    drawerContent !== null && drawerContent !== undefined && drawerContent !== false

  const legendBarId = 'orchestration-canvas-legend'

  return (
    <div
      className={cn(
        'orchestration-canvas flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-border bg-card',
        className
      )}
    >
      <CanvasHeaderBar
        filter={filter}
        onSelectFilter={setFilter}
        legendOpen={legendOpen}
        onToggleLegend={() => setLegendOpen((current) => !current)}
        legendBarId={legendBarId}
        stats={stats}
      />

      <div
        ref={paneRef}
        tabIndex={-1}
        className="relative min-h-0 flex-1 overflow-hidden bg-background"
        onKeyDown={handlePaneKeyDown}
        data-orchestration-pane=""
      >
        {paneSize ? (
          <OrchestrationFoldContext.Provider value={toggleFold}>
            <ReactFlow
              nodes={flowNodes}
              edges={flowEdges}
              nodeTypes={NODE_TYPES}
              edgeTypes={EDGE_TYPES}
              onlyRenderVisibleElements
              nodesDraggable={false}
              nodesConnectable={false}
              nodesFocusable
              edgesFocusable={false}
              elementsSelectable={false}
              panActivationKeyCode={null}
              panOnDrag
              zoomOnScroll
              minZoom={ORCHESTRATION_CANVAS_MIN_ZOOM}
              maxZoom={ORCHESTRATION_CANVAS_MAX_ZOOM}
              defaultViewport={defaultViewport}
              proOptions={{ hideAttribution: true }}
              onNodeClick={(_event, flowNode) => {
                if (flowNode.type === 'orchestrationNode') {
                  setSelectedId(flowNode.id)
                }
              }}
              onPaneClick={selectedNodeId !== null ? () => setSelectedId(null) : undefined}
            >
              <Background variant={BackgroundVariant.Dots} gap={20} size={1} />
              <CanvasViewportControls />
            </ReactFlow>
          </OrchestrationFoldContext.Provider>
        ) : null}
        {showDrawerHost && drawer ? (
          <div
            ref={drawerHostRef}
            className="orchestration-drawer-host absolute inset-y-0 right-0 z-10"
            style={{
              width: paneSize ? drawerObstruction(drawer.width, paneSize.width) : drawer.width
            }}
          >
            {drawerContent}
          </div>
        ) : null}
      </div>
      <CanvasLegendBar id={legendBarId} open={legendOpen} />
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
