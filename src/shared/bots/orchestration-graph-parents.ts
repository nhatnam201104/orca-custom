import { compareText, type ChainSummary } from './orchestration-graph-rows'
import { createdAtOf, finiteTimestamp, isLiveRowState } from './orchestration-graph-status'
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

export type SessionDispatchCandidate = {
  nodeId: string
  createdAt: number
  lastActivityAt: number
  live: boolean
}

export type ParentOverride = {
  parentId: string
  edgeKind: OrchestrationGraphEdgeKind
}

export function buildSessionDispatchIndex(
  chains: readonly ChainSummary[]
): Map<string, SessionDispatchCandidate[]> {
  const index = new Map<string, SessionDispatchCandidate[]>()
  for (const chain of chains) {
    if (chain.brokenCycle) {
      continue
    }
    for (const member of chain.members) {
      if (!member.assigneeSessionId || member.assigneeSessionId === member.creatorSessionId) {
        continue
      }
      const entry: SessionDispatchCandidate = {
        nodeId: chain.nodeId,
        createdAt: createdAtOf(member),
        lastActivityAt: finiteTimestamp(member.lastActivityAt),
        live: isLiveRowState(member.state)
      }
      const list = index.get(member.assigneeSessionId)
      if (list) {
        list.push(entry)
      } else {
        index.set(member.assigneeSessionId, [entry])
      }
    }
  }
  return index
}

function pickSessionParent(
  candidates: readonly SessionDispatchCandidate[],
  selfNodeId: string,
  childCreatedAt: number
): SessionDispatchCandidate | null {
  const eligible = candidates.filter(
    (candidate) => candidate.nodeId !== selfNodeId && candidate.createdAt <= childCreatedAt
  )
  if (eligible.length === 0) {
    return null
  }
  const byRecency = (a: SessionDispatchCandidate, b: SessionDispatchCandidate): number =>
    b.createdAt - a.createdAt ||
    b.lastActivityAt - a.lastActivityAt ||
    compareText(b.nodeId, a.nodeId)
  const liveAtCreated = eligible.filter(
    (candidate) => candidate.live || candidate.lastActivityAt >= childCreatedAt
  )
  const pool = liveAtCreated.length > 0 ? liveAtCreated : eligible
  return [...pool].sort(byRecency)[0] ?? null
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

function resolveChainMemberRefParent(
  chain: ChainSummary,
  chainNodeByDispatchId: ReadonlyMap<string, string>
): ParentOverride | null {
  const orderedMembers = [
    chain.root,
    ...chain.members.filter((member) => member.dispatchId !== chain.root.dispatchId)
  ]
  for (const member of orderedMembers) {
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
  for (const member of orderedMembers) {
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
  chainNodeByDispatchId: ReadonlyMap<string, string>,
  sessionIndex: ReadonlyMap<string, readonly SessionDispatchCandidate[]>,
  chatBySessionId: ReadonlyMap<string, string>
): ParentOverride {
  if (chain.brokenCycle) {
    return { parentId: UNKNOWN_PARENT_NODE_ID, edgeKind: 'delegate' }
  }

  const refParent = resolveChainMemberRefParent(chain, chainNodeByDispatchId)
  if (refParent) {
    return refParent
  }

  const creatorSessionId = chain.root.creatorSessionId ?? chain.latest.creatorSessionId
  if (creatorSessionId !== null) {
    const sessionCandidate = pickSessionParent(
      sessionIndex.get(creatorSessionId) ?? [],
      chain.nodeId,
      createdAtOf(chain.root)
    )
    if (sessionCandidate) {
      return { parentId: sessionCandidate.nodeId, edgeKind: 'delegate' }
    }
    const chatId = chatBySessionId.get(creatorSessionId)
    if (chatId !== undefined) {
      return { parentId: chatId, edgeKind: 'delegate' }
    }
  }

  return { parentId: UNKNOWN_PARENT_NODE_ID, edgeKind: 'delegate' }
}

export function breakParentCycles(
  dispatchNodes: ReadonlyMap<string, DraftNode>
): Map<string, ParentOverride> {
  const overrides = new Map<string, ParentOverride>()
  const visitState = new Map<string, 1 | 2>()

  for (const id of [...dispatchNodes.keys()].sort(compareText)) {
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
