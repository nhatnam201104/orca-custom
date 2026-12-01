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

export function resolveDirectRefParent(
  chain: ChainSummary,
  chainNodeByDispatchId: ReadonlyMap<string, string>
): ParentOverride | null {
  if (chain.brokenCycle) {
    return { parentId: UNKNOWN_PARENT_NODE_ID, edgeKind: 'delegate' }
  }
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
  for (const member of chain.orderedFromRoot) {
    const resolvedCreator = resolveDispatchRef(
      member.creatorDispatchId,
      member.dispatchId,
      chain.nodeId,
      chainNodeByDispatchId
    )
    if (resolvedCreator !== null) {
      return { parentId: resolvedCreator, edgeKind: 'delegate' }
    }
  }
  return null
}

export function resolveChainParent(
  chain: ChainSummary,
  directRefOverride: ParentOverride | null,
  sessionIndex: ReadonlyMap<string, SessionSearchIndex>,
  chatBySessionId: ReadonlyMap<string, string>,
  directRefParents: ReadonlyMap<string, string>
): ParentOverride {
  if (directRefOverride) {
    return directRefOverride
  }

  const creatorMember = chain.orderedFromRoot.find((member) => member.creatorSessionId !== null)
  const creatorSessionId = creatorMember?.creatorSessionId ?? null
  if (creatorMember && creatorSessionId !== null) {
    const chatId = chatBySessionId.get(creatorSessionId)
    if (chatId !== undefined) {
      return { parentId: chatId, edgeKind: 'delegate' }
    }
    const sessionCandidate = pickSessionParent(
      sessionIndex.get(creatorSessionId),
      chain.nodeId,
      createdAtOf(creatorMember),
      directRefParents
    )
    if (sessionCandidate) {
      return { parentId: sessionCandidate.nodeId, edgeKind: 'delegate' }
    }
  }

  return { parentId: UNKNOWN_PARENT_NODE_ID, edgeKind: 'delegate' }
}

export function breakParentCycles(
  dispatchNodes: ReadonlyMap<string, DraftNode>
): Map<string, ParentOverride> {
  const overrides = new Map<string, ParentOverride>()
  const visitState = new Map<string, 1 | 2>()

  for (const [id, node] of dispatchNodes) {
    if (node.parentId === null || !dispatchNodes.has(node.parentId)) {
      visitState.set(id, 2)
      continue
    }
    if (visitState.get(id) === 2) {
      continue
    }
    const path: string[] = []
    let currentId: string | null = id

    while (currentId !== null && dispatchNodes.has(currentId)) {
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
      currentId = dispatchNodes.get(currentId)?.parentId ?? null
    }

    for (const visitedId of path) {
      visitState.set(visitedId, 2)
    }
  }

  return overrides
}
