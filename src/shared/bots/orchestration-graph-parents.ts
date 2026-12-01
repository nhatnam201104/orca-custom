import type { ChainSummary } from './orchestration-graph-rows'
import { pickSessionParent, type SessionSearchIndex } from './orchestration-graph-session-index'
import { createdAtOf } from './orchestration-graph-status'
import {
  UNKNOWN_PARENT_NODE_ID,
  type OrchestrationGraphEdgeKind,
  type OrchestrationGraphNodeKind,
  type OrchestrationGraphNodeStatus,
  type OrchestrationPhase,
  type OrchestrationReviewVerdict
} from './orchestration-graph-types'

export type DraftNode = {
  id: string
  kind: OrchestrationGraphNodeKind
  parentId: string | null
  edgeKind: OrchestrationGraphEdgeKind | null
  label: string
  agent: string | null
  model: string | null
  status: OrchestrationGraphNodeStatus
  phase: OrchestrationPhase | null
  attempts: number
  dispatchId: string | null
  latestDispatchId: string | null
  role: string | null
  progressNote: string | null
  createdAt: number | null
  lastActivityAt: number | null
  itemRef: string | null
  prUrl: string | null
  pendingQuestion: string | boolean | null
  reviewVerdict: OrchestrationReviewVerdict | null
}

export type ParentOverride = {
  parentId: string
  edgeKind: OrchestrationGraphEdgeKind
}

export type ChainParentPlan =
  | { kind: 'resolved'; parent: ParentOverride; isDispatchParent: boolean }
  | { kind: 'session'; sessionId: string; createdAt: number }

function resolveDispatchRef(
  rawId: string | null,
  ownerDispatchId: string,
  chainNodeId: string,
  chainNodeByDispatchId: ReadonlyMap<string, string>
): string | null {
  if (rawId === null) {
    return null
  }
  const resolved = chainNodeByDispatchId.get(rawId)
  if (resolved === undefined) {
    return null
  }
  if (resolved === chainNodeId && rawId !== ownerDispatchId) {
    return null
  }
  return resolved
}

function findReviewParent(
  chain: ChainSummary,
  chainNodeByDispatchId: ReadonlyMap<string, string>
): ParentOverride | null {
  for (const member of chain.orderedFromRoot) {
    const resolvedReview = resolveDispatchRef(
      member.reviewOfDispatchId,
      member.dispatchId,
      chain.nodeId,
      chainNodeByDispatchId
    )
    if (resolvedReview !== null) {
      return { parentId: resolvedReview, edgeKind: 'review' }
    }
  }
  return null
}

function planCreatorFromMembers(
  chain: ChainSummary,
  chainNodeByDispatchId: ReadonlyMap<string, string>,
  chatBySessionId: ReadonlyMap<string, string>
): ChainParentPlan {
  for (const member of chain.orderedFromRoot) {
    const resolvedCreator = resolveDispatchRef(
      member.creatorDispatchId,
      member.dispatchId,
      chain.nodeId,
      chainNodeByDispatchId
    )
    if (resolvedCreator !== null) {
      return {
        kind: 'resolved',
        parent: { parentId: resolvedCreator, edgeKind: 'delegate' },
        isDispatchParent: true
      }
    }
    if (member.creatorSessionId !== null) {
      const chatId = chatBySessionId.get(member.creatorSessionId)
      if (chatId !== undefined) {
        return {
          kind: 'resolved',
          parent: { parentId: chatId, edgeKind: 'delegate' },
          isDispatchParent: false
        }
      }
      return {
        kind: 'session',
        sessionId: member.creatorSessionId,
        createdAt: createdAtOf(member)
      }
    }
  }
  return {
    kind: 'resolved',
    parent: { parentId: UNKNOWN_PARENT_NODE_ID, edgeKind: 'delegate' },
    isDispatchParent: false
  }
}

export function planChainParent(
  chain: ChainSummary,
  chainNodeByDispatchId: ReadonlyMap<string, string>,
  chatBySessionId: ReadonlyMap<string, string>
): ChainParentPlan {
  if (chain.brokenCycle) {
    return {
      kind: 'resolved',
      parent: { parentId: UNKNOWN_PARENT_NODE_ID, edgeKind: 'delegate' },
      isDispatchParent: false
    }
  }
  const reviewParent = findReviewParent(chain, chainNodeByDispatchId)
  if (reviewParent !== null) {
    return { kind: 'resolved', parent: reviewParent, isDispatchParent: true }
  }
  return planCreatorFromMembers(chain, chainNodeByDispatchId, chatBySessionId)
}

export function resolveSessionChainParent(
  chainNodeId: string,
  sessionId: string,
  createdAt: number,
  sessionIndex: ReadonlyMap<string, SessionSearchIndex>,
  dispatchParents: ReadonlyMap<string, string>
): ParentOverride {
  const candidate = pickSessionParent(
    sessionIndex.get(sessionId),
    chainNodeId,
    createdAt,
    dispatchParents
  )
  if (candidate) {
    return { parentId: candidate.nodeId, edgeKind: 'delegate' }
  }
  return { parentId: UNKNOWN_PARENT_NODE_ID, edgeKind: 'delegate' }
}

function isDispatchDraft(node: DraftNode | undefined): boolean {
  return node !== undefined && (node.kind === 'worker' || node.kind === 'reviewer')
}

export function breakParentCycles(
  allNodes: ReadonlyMap<string, DraftNode>
): Map<string, ParentOverride> {
  const overrides = new Map<string, ParentOverride>()
  const visitState = new Map<string, 1 | 2>()

  for (const [id, node] of allNodes) {
    if (
      !isDispatchDraft(node) ||
      node.parentId === null ||
      !isDispatchDraft(allNodes.get(node.parentId))
    ) {
      continue
    }
    if (visitState.get(id) === 2) {
      continue
    }
    const path: string[] = []
    let currentId: string | null = id

    while (currentId !== null && isDispatchDraft(allNodes.get(currentId))) {
      const state = visitState.get(currentId)
      if (state === 2) {
        break
      }
      if (state === 1) {
        const cycleStart = path.indexOf(currentId)
        for (const cycleId of path.slice(cycleStart)) {
          overrides.set(cycleId, { parentId: UNKNOWN_PARENT_NODE_ID, edgeKind: 'delegate' })
        }
        break
      }
      visitState.set(currentId, 1)
      path.push(currentId)
      currentId = allNodes.get(currentId)?.parentId ?? null
    }

    for (const visitedId of path) {
      visitState.set(visitedId, 2)
    }
  }

  return overrides
}
