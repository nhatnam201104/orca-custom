import {
  nodeMatchesOrchestrationFilter,
  type OrchestrationLayoutResult
} from '../../../../../shared/bots/orchestration-graph-layout'
import {
  OWNER_NODE_ID,
  type OrchestrationGraphNode
} from '../../../../../shared/bots/orchestration-graph-types'
import {
  computeNodeVisualRect,
  expandRect,
  type OrchestrationViewportRect
} from './orchestration-canvas-viewport-geometry'

export type OrchestrationPriorityNode = {
  id: string
  rect: OrchestrationViewportRect
  waiting: boolean
}

export type OrchestrationPriorityTiers = {
  focus: OrchestrationPriorityNode[]
  attention: OrchestrationPriorityNode[]
  running: OrchestrationPriorityNode[]
  owner: OrchestrationPriorityNode[]
}

function isDirectAttentionNode(node: OrchestrationGraphNode): boolean {
  if (!nodeMatchesOrchestrationFilter(node, 'attention')) {
    return false
  }
  if (node.kind === 'worker' || node.kind === 'reviewer') {
    return true
  }
  return node.kind === 'chat' && (node.aggregates.gate || node.status === 'asking')
}

function isWaitingOnOwner(node: OrchestrationGraphNode): boolean {
  return node.status === 'asking' || (node.kind === 'chat' && node.aggregates.gate)
}

function isDirectRunningNode(node: OrchestrationGraphNode): boolean {
  if (node.kind !== 'worker' && node.kind !== 'reviewer') {
    return false
  }
  return nodeMatchesOrchestrationFilter(node, 'running') || node.status === 'unverifiable'
}

function collectCoveredAncestors(
  layout: OrchestrationLayoutResult,
  ids: ReadonlySet<string>
): Set<string> {
  const byId = new Map(layout.visibleNodes.map((node) => [node.id, node]))
  const ancestors = new Set<string>()
  for (const id of ids) {
    let parentId = byId.get(id)?.parentId ?? null
    while (parentId !== null && !ancestors.has(parentId)) {
      ancestors.add(parentId)
      parentId = byId.get(parentId)?.parentId ?? null
    }
  }
  return ancestors
}

function collectDirectTierIds(layout: OrchestrationLayoutResult): {
  attentionIds: Set<string>
  runningIds: Set<string>
} {
  const attentionIds = new Set<string>()
  const runningIds = new Set<string>()
  for (const node of layout.visibleNodes) {
    if (!layout.positions.has(node.id)) {
      continue
    }
    if (isDirectAttentionNode(node)) {
      attentionIds.add(node.id)
    } else if (isDirectRunningNode(node)) {
      runningIds.add(node.id)
    }
  }
  return { attentionIds, runningIds }
}

export function collectPriorityTiers(
  layout: OrchestrationLayoutResult,
  focusNodeId: string | null
): OrchestrationPriorityTiers {
  const { attentionIds, runningIds } = collectDirectTierIds(layout)
  const attentionAncestors = collectCoveredAncestors(layout, attentionIds)
  const runningAncestors = collectCoveredAncestors(
    layout,
    new Set([...attentionIds, ...runningIds])
  )
  const tiers: OrchestrationPriorityTiers = { focus: [], attention: [], running: [], owner: [] }
  for (const node of layout.visibleNodes) {
    const box = layout.positions.get(node.id)
    if (!box) {
      continue
    }
    const entry: OrchestrationPriorityNode = {
      id: node.id,
      rect: computeNodeVisualRect(node, box),
      waiting: isWaitingOnOwner(node)
    }
    if (node.id === focusNodeId) {
      tiers.focus.push(entry)
    } else if (
      attentionIds.has(node.id) ||
      (node.id !== OWNER_NODE_ID &&
        nodeMatchesOrchestrationFilter(node, 'attention') &&
        !attentionAncestors.has(node.id))
    ) {
      tiers.attention.push(entry)
    } else if (
      runningIds.has(node.id) ||
      (node.id !== OWNER_NODE_ID &&
        nodeMatchesOrchestrationFilter(node, 'running') &&
        !runningAncestors.has(node.id))
    ) {
      tiers.running.push(entry)
    } else if (node.id === OWNER_NODE_ID) {
      tiers.owner.push(entry)
    }
  }
  return tiers
}

export function unionPriorityRects(
  nodes: readonly OrchestrationPriorityNode[]
): OrchestrationViewportRect | null {
  let bounds: OrchestrationViewportRect | null = null
  for (const node of nodes) {
    bounds = expandRect(bounds, node.rect)
  }
  return bounds
}
