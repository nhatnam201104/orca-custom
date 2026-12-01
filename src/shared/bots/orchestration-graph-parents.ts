import type { ChainSummary } from './orchestration-graph-rows'
import {
  hasNonSelfSessionCandidate,
  pickSessionParent,
  type SessionSearchIndex
} from './orchestration-graph-session-index'
import { createdAtOf } from './orchestration-graph-status'
import {
  UNKNOWN_PARENT_NODE_ID,
  type OrchestrationGraphEdgeKind,
  type OrchestrationGraphNodeKind,
  type OrchestrationGraphNodeStatus,
  type OrchestrationGraphRow,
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
  reviewTargetDispatchId: string | null
}

export type ParentOverride = {
  parentId: string
  edgeKind: OrchestrationGraphEdgeKind
}

export type ResolvedParent = {
  kind: 'resolved'
  parentId: string
  edgeKind: OrchestrationGraphEdgeKind
  isDispatchParent: boolean
}

export type DispatchParentState = {
  parents: Map<string, string>
  targets: Set<string>
}

export type ChainParentPlan =
  | ResolvedParent
  | { kind: 'session'; startIndex: number; createdAt: number }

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

export function findReviewTargetDispatchId(
  chain: ChainSummary,
  parentId: string,
  edgeKind: OrchestrationGraphEdgeKind,
  chainNodeByDispatchId: ReadonlyMap<string, string>
): string | null {
  if (edgeKind !== 'review') {
    return null
  }
  const latestRef = chain.latest.reviewOfDispatchId
  if (latestRef !== null && chainNodeByDispatchId.get(latestRef) === parentId) {
    return latestRef
  }
  for (const member of chain.orderedFromRoot) {
    if (
      member.reviewOfDispatchId !== null &&
      chainNodeByDispatchId.get(member.reviewOfDispatchId) === parentId
    ) {
      return member.reviewOfDispatchId
    }
  }
  return null
}

function resolveDirectMemberParent(
  member: OrchestrationGraphRow,
  chainNodeId: string,
  chainNodeByDispatchId: ReadonlyMap<string, string>,
  chatBySessionId: ReadonlyMap<string, string>
): ResolvedParent | null {
  const resolvedCreator = resolveDispatchRef(
    member.creatorDispatchId,
    member.dispatchId,
    chainNodeId,
    chainNodeByDispatchId
  )
  if (resolvedCreator !== null) {
    return {
      kind: 'resolved',
      parentId: resolvedCreator,
      edgeKind: 'delegate',
      isDispatchParent: true
    }
  }
  if (member.creatorSessionId !== null) {
    const chatId = chatBySessionId.get(member.creatorSessionId)
    if (chatId !== undefined) {
      return { kind: 'resolved', parentId: chatId, edgeKind: 'delegate', isDispatchParent: false }
    }
  }
  return null
}

function planCreatorFromMembers(
  chain: ChainSummary,
  chainNodeByDispatchId: ReadonlyMap<string, string>,
  chatBySessionId: ReadonlyMap<string, string>,
  sessionIndex: ReadonlyMap<string, SessionSearchIndex>
): ChainParentPlan {
  const members = chain.orderedFromRoot
  for (let i = 0; i < members.length; i += 1) {
    const member = members[i]
    const direct = resolveDirectMemberParent(
      member,
      chain.nodeId,
      chainNodeByDispatchId,
      chatBySessionId
    )
    if (direct !== null) {
      return direct
    }
    if (member.creatorSessionId !== null) {
      const search = sessionIndex.get(member.creatorSessionId)
      if (search !== undefined) {
        const createdAt = createdAtOf(member)
        if (
          i + 1 === members.length ||
          hasNonSelfSessionCandidate(search, chain.nodeId, createdAt)
        ) {
          return { kind: 'session', startIndex: i, createdAt }
        }
      }
    }
  }
  return {
    kind: 'resolved',
    parentId: UNKNOWN_PARENT_NODE_ID,
    edgeKind: 'delegate',
    isDispatchParent: false
  }
}

export function planChainParent(
  chain: ChainSummary,
  chainNodeByDispatchId: ReadonlyMap<string, string>,
  chatBySessionId: ReadonlyMap<string, string>,
  sessionIndex: ReadonlyMap<string, SessionSearchIndex>
): ChainParentPlan {
  if (chain.brokenCycle) {
    return {
      kind: 'resolved',
      parentId: UNKNOWN_PARENT_NODE_ID,
      edgeKind: 'delegate',
      isDispatchParent: false
    }
  }
  const reviewParent = findReviewParent(chain, chainNodeByDispatchId)
  if (reviewParent !== null) {
    return {
      kind: 'resolved',
      parentId: reviewParent.parentId,
      edgeKind: reviewParent.edgeKind,
      isDispatchParent: true
    }
  }
  return planCreatorFromMembers(chain, chainNodeByDispatchId, chatBySessionId, sessionIndex)
}

export function resolveSessionChainParent(
  chain: ChainSummary,
  startIndex: number,
  chainNodeByDispatchId: ReadonlyMap<string, string>,
  chatBySessionId: ReadonlyMap<string, string>,
  sessionIndex: ReadonlyMap<string, SessionSearchIndex>,
  parentState: DispatchParentState
): ResolvedParent {
  const members = chain.orderedFromRoot
  for (let i = startIndex; i < members.length; i += 1) {
    const member = members[i]
    if (i > startIndex) {
      const direct = resolveDirectMemberParent(
        member,
        chain.nodeId,
        chainNodeByDispatchId,
        chatBySessionId
      )
      if (direct !== null) {
        return direct
      }
    }
    if (member.creatorSessionId !== null) {
      const candidate = pickSessionParent(
        sessionIndex.get(member.creatorSessionId),
        chain.nodeId,
        createdAtOf(member),
        parentState.parents,
        parentState.targets
      )
      if (candidate) {
        return {
          kind: 'resolved',
          parentId: candidate.nodeId,
          edgeKind: 'delegate',
          isDispatchParent: true
        }
      }
    }
  }
  return {
    kind: 'resolved',
    parentId: UNKNOWN_PARENT_NODE_ID,
    edgeKind: 'delegate',
    isDispatchParent: false
  }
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
