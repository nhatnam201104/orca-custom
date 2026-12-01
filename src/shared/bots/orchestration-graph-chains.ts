import { isRunningStatus, resolveDispatchStatus } from './orchestration-graph-status'
import {
  UNKNOWN_PARENT_NODE_ID,
  type OrchestrationGraphEdgeKind,
  type OrchestrationGraphNodeKind,
  type OrchestrationGraphNodeStatus,
  type OrchestrationGraphRow,
  type OrchestrationPhase,
  type OrchestrationReviewVerdict
} from './orchestration-graph-types'

export type ChainSummary = {
  id: string
  root: OrchestrationGraphRow
  latest: OrchestrationGraphRow
  members: OrchestrationGraphRow[]
  phase: OrchestrationPhase | null
  prUrl: string | null
  itemRef: string | null
  brokenCycle: boolean
}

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
  lastActivityAt: number | null
  itemRef: string | null
  prUrl: string | null
  pendingQuestion: string | boolean | null
  reviewVerdict: OrchestrationReviewVerdict | null
}

export function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

export function deduplicateRows(rows: readonly OrchestrationGraphRow[]): OrchestrationGraphRow[] {
  const byId = new Map<string, OrchestrationGraphRow>()
  for (const row of rows) {
    const existing = byId.get(row.dispatchId)
    if (!existing || row.lastActivityAt >= existing.lastActivityAt) {
      byId.set(row.dispatchId, row)
    }
  }
  return [...byId.values()].sort((a, b) => compareText(a.dispatchId, b.dispatchId))
}

export function collapseChains(rows: readonly OrchestrationGraphRow[]): {
  chains: ChainSummary[]
  chainRootByDispatchId: Map<string, string>
} {
  const rowsById = new Map(rows.map((row) => [row.dispatchId, row]))
  const brokenCycleIds = new Set<string>()
  const rootOf = new Map<string, string>()
  const depthInChain = new Map<string, number>()

  for (const row of rows) {
    const visited = new Set<string>()
    const path: string[] = []
    let current: OrchestrationGraphRow | undefined = row

    while (current) {
      if (visited.has(current.dispatchId) || brokenCycleIds.has(current.dispatchId)) {
        for (const id of path) {
          brokenCycleIds.add(id)
        }
        break
      }
      visited.add(current.dispatchId)
      path.push(current.dispatchId)
      const predecessorId = current.followUpOf ?? current.retryOf
      current = predecessorId !== null ? rowsById.get(predecessorId) : undefined
    }

    if (!brokenCycleIds.has(row.dispatchId)) {
      const rootId = path.at(-1) ?? row.dispatchId
      rootOf.set(row.dispatchId, rootId)
      depthInChain.set(row.dispatchId, path.length - 1)
    }
  }

  const grouped = new Map<string, OrchestrationGraphRow[]>()
  for (const row of rows) {
    if (brokenCycleIds.has(row.dispatchId)) {
      continue
    }
    const rootId = rootOf.get(row.dispatchId) ?? row.dispatchId
    const bucket = grouped.get(rootId)
    if (bucket) {
      bucket.push(row)
    } else {
      grouped.set(rootId, [row])
    }
  }

  const chainRootByDispatchId = new Map<string, string>()
  const chains: ChainSummary[] = []

  for (const [rootId, members] of grouped) {
    const root = rowsById.get(rootId) ?? members[0]
    const orderedLatestFirst = [...members].sort(
      (a, b) =>
        b.lastActivityAt - a.lastActivityAt ||
        (depthInChain.get(b.dispatchId) ?? 0) - (depthInChain.get(a.dispatchId) ?? 0) ||
        compareText(b.dispatchId, a.dispatchId)
    )
    const latest = orderedLatestFirst[0]
    const phase = orderedLatestFirst.find((entry) => entry.phase !== null)?.phase ?? null
    const prUrl = orderedLatestFirst.find((entry) => entry.prUrl !== null)?.prUrl ?? null
    const itemRef = orderedLatestFirst.find((entry) => entry.itemRef !== null)?.itemRef ?? null
    for (const member of members) {
      chainRootByDispatchId.set(member.dispatchId, rootId)
    }
    chains.push({
      id: rootId,
      root,
      latest,
      members,
      phase,
      prUrl,
      itemRef,
      brokenCycle: false
    })
  }

  for (const id of [...brokenCycleIds].sort(compareText)) {
    const row = rowsById.get(id)
    if (!row) {
      continue
    }
    chainRootByDispatchId.set(row.dispatchId, row.dispatchId)
    chains.push({
      id: row.dispatchId,
      root: row,
      latest: row,
      members: [row],
      phase: row.phase,
      prUrl: row.prUrl,
      itemRef: row.itemRef,
      brokenCycle: true
    })
  }

  return { chains, chainRootByDispatchId }
}

export function buildLiveSessionDispatchIndex(
  chains: readonly ChainSummary[]
): Map<string, { nodeId: string; lastActivityAt: number }[]> {
  const index = new Map<string, { nodeId: string; lastActivityAt: number }[]>()
  for (const chain of chains) {
    if (chain.brokenCycle) {
      continue
    }
    const isReviewer = (chain.latest.reviewOfDispatchId ?? chain.root.reviewOfDispatchId) !== null
    if (!isRunningStatus(resolveDispatchStatus(chain.latest, isReviewer))) {
      continue
    }
    for (const member of chain.members) {
      if (
        !member.assigneeSessionId ||
        !isRunningStatus(resolveDispatchStatus(member, isReviewer))
      ) {
        continue
      }
      const list = index.get(member.assigneeSessionId)
      const entry = { nodeId: chain.id, lastActivityAt: member.lastActivityAt }
      if (list) {
        list.push(entry)
      } else {
        index.set(member.assigneeSessionId, [entry])
      }
    }
  }
  for (const list of index.values()) {
    list.sort((a, b) => b.lastActivityAt - a.lastActivityAt || compareText(b.nodeId, a.nodeId))
  }
  return index
}

export function resolveChainParent(
  chain: ChainSummary,
  chainRootByDispatchId: ReadonlyMap<string, string>,
  liveSessionIndex: ReadonlyMap<string, readonly { nodeId: string; lastActivityAt: number }[]>,
  chatBySessionId: ReadonlyMap<string, string>
): { parentId: string; edgeKind: OrchestrationGraphEdgeKind } {
  if (chain.brokenCycle) {
    return { parentId: UNKNOWN_PARENT_NODE_ID, edgeKind: 'delegate' }
  }

  const reviewTargetId = chain.latest.reviewOfDispatchId ?? chain.root.reviewOfDispatchId
  if (reviewTargetId !== null) {
    const resolvedTarget = chainRootByDispatchId.get(reviewTargetId)
    if (resolvedTarget !== undefined) {
      return { parentId: resolvedTarget, edgeKind: 'review' }
    }
  }

  const creatorDispatchId = chain.root.creatorDispatchId ?? chain.latest.creatorDispatchId
  if (creatorDispatchId !== null) {
    const resolvedCreator = chainRootByDispatchId.get(creatorDispatchId)
    if (resolvedCreator !== undefined) {
      return { parentId: resolvedCreator, edgeKind: 'delegate' }
    }
  }

  const creatorSessionId = chain.root.creatorSessionId ?? chain.latest.creatorSessionId
  if (creatorSessionId !== null) {
    const liveCandidate = liveSessionIndex
      .get(creatorSessionId)
      ?.find((candidate) => candidate.nodeId !== chain.id)
    if (liveCandidate) {
      return { parentId: liveCandidate.nodeId, edgeKind: 'delegate' }
    }
    const chatId = chatBySessionId.get(creatorSessionId)
    if (chatId !== undefined) {
      return { parentId: chatId, edgeKind: 'delegate' }
    }
  }

  return { parentId: UNKNOWN_PARENT_NODE_ID, edgeKind: 'delegate' }
}

export function breakParentCycles(dispatchNodes: Map<string, DraftNode>): void {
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
          const cycleNode = dispatchNodes.get(cycleId)
          if (cycleNode) {
            cycleNode.parentId = UNKNOWN_PARENT_NODE_ID
            cycleNode.edgeKind = 'delegate'
          }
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
}
