import type {
  OrchestrationGraph,
  OrchestrationGraphNode,
  OrchestrationGraphNodeStatus
} from './orchestration-graph-types'

export type OrchestrationFilter = 'all' | 'running' | 'attention'

export type OrchestrationStats = {
  working: number
  asking: number
  failed: number
  completed: number
}

export function isRunningNodeStatus(status: OrchestrationGraphNodeStatus): boolean {
  return status === 'working' || status === 'asking'
}

export function isAttentionNodeStatus(status: OrchestrationGraphNodeStatus): boolean {
  return status === 'asking' || status === 'failed' || status === 'fail'
}

function isActiveDispatchAttention(node: OrchestrationGraphNode): boolean {
  if (node.status === 'asking' || node.status === 'failed') {
    return true
  }
  return node.status === 'fail' && node.aggregates.attention > 0
}

export function nodeMatchesOrchestrationFilter(
  node: OrchestrationGraphNode,
  filter: OrchestrationFilter
): boolean {
  if (filter === 'all') {
    return true
  }
  if (filter === 'running') {
    return isRunningNodeStatus(node.status) || node.aggregates.running > 0
  }
  if (node.kind === 'worker' || node.kind === 'reviewer') {
    return isActiveDispatchAttention(node)
  }
  return node.aggregates.attention > 0 || node.aggregates.gate
}

export function computeSubtreeFilterMatches(
  graph: OrchestrationGraph,
  filter: OrchestrationFilter
): Set<string> {
  if (filter === 'all') {
    return new Set(graph.nodes.map((node) => node.id))
  }
  const nodeById = new Map<string, OrchestrationGraphNode>()
  for (const node of graph.nodes) {
    nodeById.set(node.id, node)
  }
  const childrenByParent = new Map<string, OrchestrationGraphNode[]>()
  for (const node of graph.nodes) {
    if (node.parentId === null || !nodeById.has(node.parentId)) {
      continue
    }
    const list = childrenByParent.get(node.parentId)
    if (list) {
      list.push(node)
    } else {
      childrenByParent.set(node.parentId, [node])
    }
  }

  const matched = new Set<string>()
  const visited = new Set<string>()

  function visit(nodeId: string): boolean {
    if (visited.has(nodeId)) {
      return matched.has(nodeId)
    }
    visited.add(nodeId)
    const node = nodeById.get(nodeId)
    if (!node) {
      return false
    }
    let selfOrChildMatches = nodeMatchesOrchestrationFilter(node, filter)
    for (const child of childrenByParent.get(nodeId) ?? []) {
      if (visit(child.id)) {
        selfOrChildMatches = true
      }
    }
    if (selfOrChildMatches || node.depth === 0) {
      matched.add(nodeId)
    }
    return selfOrChildMatches
  }

  for (const node of graph.nodes) {
    visit(node.id)
  }
  return matched
}

export function computeOrchestrationStats(graph: OrchestrationGraph): OrchestrationStats {
  let working = 0
  let asking = 0
  let failed = 0
  let completed = 0
  for (const node of graph.nodes) {
    if (node.kind !== 'worker' && node.kind !== 'reviewer') {
      continue
    }
    if (node.status === 'working') {
      working += 1
    } else if (node.status === 'asking') {
      asking += 1
    } else if (
      node.status === 'failed' ||
      (node.status === 'fail' && node.aggregates.attention > 0)
    ) {
      failed += 1
    } else if (node.status === 'completed' || node.status === 'pass') {
      completed += 1
    }
  }
  return { working, asking, failed, completed }
}
