import type { OrchestrationGraph, OrchestrationGraphNode } from './orchestration-graph-types'

export const ORCHESTRATION_BIG_GRAPH_NODE_THRESHOLD = 40

export function isBigOrchestrationGraph(graph: OrchestrationGraph): boolean {
  return graph.nodes.length >= ORCHESTRATION_BIG_GRAPH_NODE_THRESHOLD
}

function isRunningOrNeedsAttention(node: OrchestrationGraphNode): boolean {
  return (
    node.aggregates.running > 0 ||
    node.aggregates.attention > 0 ||
    node.aggregates.gate ||
    node.status === 'asking'
  )
}

export function getDefaultCollapsedNodeIds(graph: OrchestrationGraph): Set<string> {
  const nodeIds = new Set(graph.nodes.map((node) => node.id))
  const hasChildren = new Set<string>()
  for (const node of graph.nodes) {
    if (node.parentId !== null && nodeIds.has(node.parentId)) {
      hasChildren.add(node.parentId)
    }
  }

  const bigGraph = isBigOrchestrationGraph(graph)
  const collapsed = new Set<string>()
  for (const node of graph.nodes) {
    if (node.depth === 0 || !hasChildren.has(node.id)) {
      continue
    }
    if ((node.kind === 'chat' || node.kind === 'group') && !isRunningOrNeedsAttention(node)) {
      collapsed.add(node.id)
      continue
    }
    if (
      bigGraph &&
      (node.kind === 'worker' || node.kind === 'reviewer') &&
      !isRunningOrNeedsAttention(node) &&
      node.status !== 'working'
    ) {
      collapsed.add(node.id)
    }
  }
  return collapsed
}
