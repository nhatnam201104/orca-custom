import {
  computeSubNodePositions,
  isRunningNodeStatus,
  type OrchestrationFilter,
  type OrchestrationLayoutResult
} from '../../../../../shared/bots/orchestration-graph-layout'
import type { OrchestrationBotSubNode } from './orchestration-canvas-presentation'
import type { OrchestrationFlowEdgeType } from './OrchestrationCanvasEdge'
import type {
  OrchestrationFlowNodeType,
  OrchestrationSubFlowNodeType
} from './OrchestrationCanvasNodes'

export type OrchestrationCanvasFlowNode = OrchestrationFlowNodeType | OrchestrationSubFlowNodeType

export type BuildOrchestrationFlowInput = {
  layout: OrchestrationLayoutResult
  filter: OrchestrationFilter
  filterMatches: ReadonlySet<string>
  resolvedBotSubs: ReadonlyMap<string, readonly OrchestrationBotSubNode[]>
  collapsedIds: ReadonlySet<string>
  selectedNodeId: string | null
  botSubtitles?: ReadonlyMap<string, string>
  chatNotes?: ReadonlyMap<string, string>
  now: number
}

export function buildOrchestrationFlowElements({
  layout,
  filter,
  filterMatches,
  resolvedBotSubs,
  collapsedIds,
  selectedNodeId,
  botSubtitles,
  chatNotes,
  now
}: BuildOrchestrationFlowInput): {
  flowNodes: OrchestrationCanvasFlowNode[]
  flowEdges: OrchestrationFlowEdgeType[]
} {
  const nodesById = new Map(layout.visibleNodes.map((node) => [node.id, node]))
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

    flowNodes.push({
      id: node.id,
      type: 'orchestrationNode',
      position: { x: box.x, y: box.y },
      draggable: false,
      selectable: true,
      data: {
        node,
        childCount,
        hiddenCount,
        collapsed: collapsedIds.has(node.id),
        dimmed,
        selected: selectedNodeId === node.id,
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
        const subNodeId = `sub:${node.id}:${sub.id}`
        flowNodes.push({
          id: subNodeId,
          type: 'orchestrationSubNode',
          position: { x: subPos.x, y: subPos.y },
          draggable: false,
          selectable: false,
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
        : target && isRunningNodeStatus(target.status)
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
      data: {
        edgeKind,
        dimmed
      }
    })
  }

  return { flowNodes, flowEdges }
}
