import type { Translate } from '@/i18n/use-translate'
import {
  computeSubNodePositions,
  isRunningNodeStatus,
  type OrchestrationFilter,
  type OrchestrationLayoutResult
} from '../../../../../shared/bots/orchestration-graph-layout'
import type { OrchestrationGraph } from '../../../../../shared/bots/orchestration-graph-model'
import { encodeGraphIdPart } from '../../../../../shared/bots/orchestration-graph-types'
import {
  formatOrchestrationNodeAriaLabel,
  type OrchestrationBotSubNode
} from './orchestration-canvas-presentation'
import type { OrchestrationFlowEdgeType } from './OrchestrationCanvasEdge'
import type {
  OrchestrationFlowNodeType,
  OrchestrationSubFlowNodeType
} from './OrchestrationCanvasNodes'

export type OrchestrationCanvasFlowNode = OrchestrationFlowNodeType | OrchestrationSubFlowNodeType

export type BuildOrchestrationFlowInput = {
  graph: OrchestrationGraph
  layout: OrchestrationLayoutResult
  filter: OrchestrationFilter
  filterMatches: ReadonlySet<string>
  resolvedBotSubs: ReadonlyMap<string, readonly OrchestrationBotSubNode[]>
  collapsedIds: ReadonlySet<string>
  selectedNodeId: string | null
  botSubtitles?: ReadonlyMap<string, string>
  chatNotes?: ReadonlyMap<string, string>
  now: number
  t: Translate
}

function collectGateLivePathIds(graph: OrchestrationGraph): Set<string> {
  const pathIds = new Set<string>()
  for (const node of graph.nodes) {
    if (node.kind === 'chat' && node.aggregates.gate) {
      pathIds.add(node.id)
      if (node.parentId !== null) {
        pathIds.add(node.parentId)
      }
    }
  }
  return pathIds
}

export function buildOrchestrationFlowElements({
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
}: BuildOrchestrationFlowInput): {
  flowNodes: OrchestrationCanvasFlowNode[]
  flowEdges: OrchestrationFlowEdgeType[]
} {
  const nodesById = new Map(layout.visibleNodes.map((node) => [node.id, node]))
  const liveGatePathIds = collectGateLivePathIds(graph)
  const flowNodes: OrchestrationCanvasFlowNode[] = []
  const flowEdges: OrchestrationFlowEdgeType[] = []

  for (const node of layout.visibleNodes) {
    const box = layout.positions.get(node.id)
    if (!box) {
      continue
    }
    const dimmed = filter !== 'all' && node.depth > 0 && !filterMatches.has(node.id)
    const subs = node.kind === 'bot' ? (resolvedBotSubs.get(node.id) ?? []) : []
    const childCount = layout.childCounts.get(node.id) ?? 0
    const hiddenCount = layout.descendantCounts.get(node.id) ?? childCount
    const selected = selectedNodeId === node.id

    flowNodes.push({
      id: node.id,
      type: 'orchestrationNode',
      position: { x: box.x, y: box.y },
      draggable: false,
      selectable: true,
      focusable: true,
      selected,
      ariaLabel: formatOrchestrationNodeAriaLabel(node, t),
      data: {
        node,
        childCount,
        hiddenCount,
        collapsed: collapsedIds.has(node.id),
        dimmed,
        selected,
        subtitle: node.kind === 'bot' ? (botSubtitles?.get(node.id) ?? null) : null,
        chatNote: node.kind === 'chat' ? (chatNotes?.get(node.id) ?? null) : null,
        subs,
        now
      }
    })

    if (node.kind === 'bot' && subs.length > 0) {
      const subPositions = computeSubNodePositions(box.x, box.y, subs.length)
      subs.forEach((sub, index) => {
        const subPos = subPositions[index]
        if (!subPos) {
          return
        }
        const subNodeId = `sub:${node.id}:${encodeGraphIdPart(sub.id)}`
        flowNodes.push({
          id: subNodeId,
          type: 'orchestrationSubNode',
          position: { x: subPos.x, y: subPos.y },
          draggable: false,
          selectable: false,
          focusable: false,
          data: {
            sub,
            dimmed
          }
        })
        flowEdges.push({
          id: `edge:${node.id}:${subNodeId}`,
          source: node.id,
          sourceHandle: `sub-${sub.id}`,
          target: subNodeId,
          targetHandle: 'target-top',
          type: 'orchestrationEdge',
          selectable: false,
          focusable: false,
          data: {
            edgeKind: 'sub',
            dimmed
          }
        })
      })
    }
  }

  for (const edge of layout.visibleEdges) {
    const target = nodesById.get(edge.to)
    const edgeKind =
      edge.kind === 'review'
        ? 'review'
        : target && (isRunningNodeStatus(target.status) || liveGatePathIds.has(target.id))
          ? 'live'
          : 'delegate'
    const dimmed =
      filter !== 'all' && (!filterMatches.has(edge.from) || !filterMatches.has(edge.to))
    flowEdges.push({
      id: `edge:${edge.from}:${edge.to}`,
      source: edge.from,
      sourceHandle: 'source-right',
      target: edge.to,
      targetHandle: 'target-left',
      type: 'orchestrationEdge',
      selectable: false,
      focusable: false,
      data: {
        edgeKind,
        dimmed
      }
    })
  }

  return { flowNodes, flowEdges }
}
