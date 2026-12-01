import { buildDraftNodes, indexGraphInputs } from './orchestration-graph-drafts'
import type { DraftNode } from './orchestration-graph-parents'
import { phaseIndexOf } from './orchestration-graph-status'
import {
  buildChildrenIndex,
  computeSubtreeTotals,
  type SubtreeTotals
} from './orchestration-graph-totals'
import {
  ORCHESTRATION_PHASES,
  OWNER_NODE_ID,
  type OrchestrationGraph,
  type OrchestrationGraphEdge,
  type OrchestrationGraphInput,
  type OrchestrationGraphNode,
  type OrchestrationGraphNodeStatus,
  type OrchestrationPhase
} from './orchestration-graph-types'

export {
  botNodeId,
  chatNodeId,
  dispatchNodeId,
  ORCHESTRATION_PHASES,
  OWNER_NODE_ID,
  UNKNOWN_PARENT_NODE_ID,
  type OrchestrationGraph,
  type OrchestrationGraphAggregates,
  type OrchestrationGraphBotInput,
  type OrchestrationGraphChatInput,
  type OrchestrationGraphEdge,
  type OrchestrationGraphEdgeKind,
  type OrchestrationGraphInput,
  type OrchestrationGraphNode,
  type OrchestrationGraphNodeKind,
  type OrchestrationGraphNodeStatus,
  type OrchestrationGraphRow,
  type OrchestrationGraphRowState,
  type OrchestrationPhase,
  type OrchestrationReviewVerdict
} from './orchestration-graph-types'

function resolveOutputStatus(
  draft: DraftNode,
  totals: SubtreeTotals
): OrchestrationGraphNodeStatus {
  const isContainer =
    draft.kind === 'owner' ||
    draft.kind === 'bot' ||
    draft.kind === 'chat' ||
    draft.kind === 'group'
  if (!isContainer) {
    return draft.status
  }
  if (totals.running > 0) {
    return 'working'
  }
  if (totals.attention > 0) {
    return 'failed'
  }
  return totals.dispatchCount > 0 ? 'completed' : 'idle'
}

function resolveOutputPhase(draft: DraftNode, totals: SubtreeTotals): OrchestrationPhase | null {
  if (draft.kind !== 'chat') {
    return draft.phase
  }
  return totals.maxPhaseIndex !== null ? (ORCHESTRATION_PHASES[totals.maxPhaseIndex] ?? null) : null
}

function toOutputNode(
  draft: DraftNode,
  depth: number,
  totals: SubtreeTotals
): OrchestrationGraphNode {
  const phase = resolveOutputPhase(draft, totals)
  return {
    id: draft.id,
    kind: draft.kind,
    parentId: draft.parentId,
    label: draft.label,
    agent: draft.agent,
    model: draft.model,
    status: resolveOutputStatus(draft, totals),
    phase,
    aggregates: {
      running: totals.running,
      attention: totals.attention,
      phaseIndex: phaseIndexOf(phase),
      gate: phase === 'approve'
    },
    depth,
    attempts: draft.attempts,
    dispatchId: draft.dispatchId,
    latestDispatchId: draft.latestDispatchId,
    role: draft.role,
    progressNote: draft.progressNote,
    lastActivityAt: draft.lastActivityAt,
    itemRef: draft.itemRef,
    prUrl: draft.prUrl,
    pendingQuestion: draft.pendingQuestion,
    reviewVerdict: draft.reviewVerdict
  }
}

function emitGraph(
  allNodes: ReadonlyMap<string, DraftNode>,
  childrenByParent: ReadonlyMap<string, readonly DraftNode[]>,
  totalsById: ReadonlyMap<string, SubtreeTotals>
): OrchestrationGraph {
  const nodes: OrchestrationGraphNode[] = []
  const edges: OrchestrationGraphEdge[] = []
  const root = allNodes.get(OWNER_NODE_ID)
  if (!root) {
    return { nodes, edges }
  }
  const stackNodes: DraftNode[] = [root]
  const stackDepths: number[] = [0]

  while (stackNodes.length > 0) {
    const draft = stackNodes.pop()
    const depth = stackDepths.pop() ?? 0
    if (draft === undefined) {
      continue
    }
    const totals = totalsById.get(draft.id) ?? {
      running: 0,
      attention: 0,
      dispatchCount: 0,
      maxPhaseIndex: null
    }
    nodes.push(toOutputNode(draft, depth, totals))
    if (draft.parentId !== null && draft.edgeKind !== null) {
      edges.push({ from: draft.parentId, to: draft.id, kind: draft.edgeKind })
    }
    const children = childrenByParent.get(draft.id)
    if (children) {
      for (let i = children.length - 1; i >= 0; i -= 1) {
        stackNodes.push(children[i])
        stackDepths.push(depth + 1)
      }
    }
  }

  return { nodes, edges }
}

export function buildOrchestrationGraph(input: OrchestrationGraphInput): OrchestrationGraph {
  const indexed = indexGraphInputs(input)
  const allNodes = buildDraftNodes(indexed)
  const childrenByParent = buildChildrenIndex(allNodes)
  const totalsById = computeSubtreeTotals(allNodes, childrenByParent)
  return emitGraph(allNodes, childrenByParent, totalsById)
}
