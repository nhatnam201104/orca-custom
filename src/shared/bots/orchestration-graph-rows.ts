import { createdAtOf, finiteTimestamp, rowStateRank } from './orchestration-graph-status'
import {
  dispatchNodeId,
  type OrchestrationGraphRow,
  type OrchestrationPhase
} from './orchestration-graph-types'

export type ChainSummary = {
  id: string
  nodeId: string
  root: OrchestrationGraphRow
  latest: OrchestrationGraphRow
  members: OrchestrationGraphRow[]
  orderedFromRoot: OrchestrationGraphRow[]
  phase: OrchestrationPhase | null
  prUrl: string | null
  itemRef: string | null
  brokenCycle: boolean
}

export function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

function canonicalRowKey(row: OrchestrationGraphRow): string {
  return JSON.stringify([
    row.dispatchId,
    row.state,
    finiteTimestamp(row.lastActivityAt),
    createdAtOf(row),
    row.title,
    row.progressNote,
    row.agent,
    row.model,
    row.phase,
    row.reviewOfDispatchId,
    row.reviewVerdict,
    row.pendingQuestion,
    row.creatorDispatchId,
    row.creatorSessionId,
    row.assigneeSessionId,
    row.followUpOf,
    row.retryOf,
    row.itemRef,
    row.prUrl,
    row.role ?? null,
    row.depth
  ])
}

function isBetterDuplicate(next: OrchestrationGraphRow, current: OrchestrationGraphRow): boolean {
  const nextTs = finiteTimestamp(next.lastActivityAt)
  const currTs = finiteTimestamp(current.lastActivityAt)
  if (nextTs !== currTs) {
    return nextTs > currTs
  }
  const rankDiff = rowStateRank(next.state) - rowStateRank(current.state)
  if (rankDiff !== 0) {
    return rankDiff > 0
  }
  return compareText(canonicalRowKey(next), canonicalRowKey(current)) > 0
}

export function deduplicateRowsById(
  rows: readonly OrchestrationGraphRow[]
): Map<string, OrchestrationGraphRow> {
  const byId = new Map<string, OrchestrationGraphRow>()
  for (const row of rows) {
    const existing = byId.get(row.dispatchId)
    if (!existing || isBetterDuplicate(row, existing)) {
      byId.set(row.dispatchId, row)
    }
  }
  return byId
}

function traceChainFromRow(
  row: OrchestrationGraphRow,
  rowsById: ReadonlyMap<string, OrchestrationGraphRow>,
  brokenCycleIds: Set<string>,
  rootOf: Map<string, string>,
  depthInChain: Map<string, number>
): void {
  const visited = new Set<string>()
  const path: string[] = []
  let current: OrchestrationGraphRow | undefined = row

  while (current) {
    const currId = current.dispatchId
    if (visited.has(currId) || brokenCycleIds.has(currId)) {
      for (const id of path) {
        brokenCycleIds.add(id)
      }
      return
    }
    const knownRoot = rootOf.get(currId)
    if (knownRoot !== undefined) {
      const baseDepth = depthInChain.get(currId) ?? 0
      for (let i = path.length - 1; i >= 0; i -= 1) {
        rootOf.set(path[i], knownRoot)
        depthInChain.set(path[i], baseDepth + (path.length - i))
      }
      return
    }
    visited.add(currId)
    path.push(currId)
    const predecessorId = current.followUpOf ?? current.retryOf
    current = predecessorId !== null ? rowsById.get(predecessorId) : undefined
  }

  const rootId = path.at(-1) ?? row.dispatchId
  for (let i = path.length - 1; i >= 0; i -= 1) {
    rootOf.set(path[i], rootId)
    depthInChain.set(path[i], path.length - 1 - i)
  }
}

function isNewerTip(candidate: OrchestrationGraphRow, current: OrchestrationGraphRow): boolean {
  const createdDiff = createdAtOf(candidate) - createdAtOf(current)
  if (createdDiff !== 0) {
    return createdDiff > 0
  }
  const activityDiff =
    finiteTimestamp(candidate.lastActivityAt) - finiteTimestamp(current.lastActivityAt)
  if (activityDiff !== 0) {
    return activityDiff > 0
  }
  return compareText(candidate.dispatchId, current.dispatchId) > 0
}

function selectChainTip(members: readonly OrchestrationGraphRow[]): OrchestrationGraphRow {
  const nonLeaves = new Set<string>()
  for (const member of members) {
    const pred = member.followUpOf ?? member.retryOf
    if (pred !== null) {
      nonLeaves.add(pred)
    }
  }
  let bestLeaf: OrchestrationGraphRow | undefined
  let bestAny = members[0]
  for (const member of members) {
    if (isNewerTip(member, bestAny)) {
      bestAny = member
    }
    if (!nonLeaves.has(member.dispatchId)) {
      if (bestLeaf === undefined || isNewerTip(member, bestLeaf)) {
        bestLeaf = member
      }
    }
  }
  return bestLeaf ?? bestAny
}

function findInChainLineage<T>(
  tip: OrchestrationGraphRow,
  memberById: ReadonlyMap<string, OrchestrationGraphRow>,
  includeRetry: boolean,
  pick: (row: OrchestrationGraphRow) => T | null
): T | null {
  const seen = new Set<string>()
  let current: OrchestrationGraphRow | undefined = tip
  while (current && !seen.has(current.dispatchId)) {
    const value = pick(current)
    if (value !== null) {
      return value
    }
    seen.add(current.dispatchId)
    const predId = includeRetry ? (current.followUpOf ?? current.retryOf) : current.followUpOf
    current = predId !== null ? memberById.get(predId) : undefined
  }
  return null
}

function buildChainSummary(
  rootId: string,
  members: OrchestrationGraphRow[],
  rowsById: ReadonlyMap<string, OrchestrationGraphRow>,
  depthInChain: ReadonlyMap<string, number>
): ChainSummary {
  const root = rowsById.get(rootId) ?? members[0]
  const orderedFromRoot =
    members.length <= 1
      ? members
      : [...members].sort(
          (a, b) =>
            (depthInChain.get(a.dispatchId) ?? 0) - (depthInChain.get(b.dispatchId) ?? 0) ||
            createdAtOf(a) - createdAtOf(b) ||
            compareText(a.dispatchId, b.dispatchId)
        )
  const latest = members.length === 1 ? members[0] : selectChainTip(members)
  const memberById = new Map<string, OrchestrationGraphRow>()
  for (const member of members) {
    memberById.set(member.dispatchId, member)
  }
  return {
    id: rootId,
    nodeId: dispatchNodeId(rootId),
    root,
    latest,
    members,
    orderedFromRoot,
    phase: latest.phase,
    prUrl:
      members.length === 1
        ? latest.prUrl
        : findInChainLineage(latest, memberById, false, (row) => row.prUrl),
    itemRef:
      members.length === 1
        ? latest.itemRef
        : findInChainLineage(latest, memberById, true, (row) => row.itemRef),
    brokenCycle: false
  }
}

function buildSingleRowSummary(row: OrchestrationGraphRow, brokenCycle: boolean): ChainSummary {
  const single = [row]
  return {
    id: row.dispatchId,
    nodeId: dispatchNodeId(row.dispatchId),
    root: row,
    latest: row,
    members: single,
    orderedFromRoot: single,
    phase: row.phase,
    prUrl: row.prUrl,
    itemRef: row.itemRef,
    brokenCycle
  }
}

function partitionRowsForChains(
  rowsById: ReadonlyMap<string, OrchestrationGraphRow>,
  brokenCycleIds: ReadonlySet<string>,
  rootOf: ReadonlyMap<string, string>,
  chains: ChainSummary[],
  chainNodeByDispatchId: Map<string, string>
): Map<string, OrchestrationGraphRow[]> {
  const grouped = new Map<string, OrchestrationGraphRow[]>()
  for (const row of rowsById.values()) {
    if (brokenCycleIds.has(row.dispatchId)) {
      continue
    }
    const rootId = rootOf.get(row.dispatchId)
    if (rootId === undefined) {
      const summary = buildSingleRowSummary(row, false)
      chainNodeByDispatchId.set(row.dispatchId, summary.nodeId)
      chains.push(summary)
      continue
    }
    const bucket = grouped.get(rootId)
    if (bucket) {
      bucket.push(row)
    } else {
      grouped.set(rootId, [row])
    }
  }
  return grouped
}

function appendBrokenCycleSummaries(
  brokenCycleIds: ReadonlySet<string>,
  rowsById: ReadonlyMap<string, OrchestrationGraphRow>,
  chains: ChainSummary[],
  chainNodeByDispatchId: Map<string, string>
): void {
  for (const id of [...brokenCycleIds].sort(compareText)) {
    const row = rowsById.get(id)
    if (!row) {
      continue
    }
    const summary = buildSingleRowSummary(row, true)
    chainNodeByDispatchId.set(row.dispatchId, summary.nodeId)
    chains.push(summary)
  }
}

export function collapseChains(rowsById: ReadonlyMap<string, OrchestrationGraphRow>): {
  chains: ChainSummary[]
  chainNodeByDispatchId: Map<string, string>
} {
  const brokenCycleIds = new Set<string>()
  const rootOf = new Map<string, string>()
  const depthInChain = new Map<string, number>()

  for (const row of rowsById.values()) {
    if (
      (row.followUpOf !== null || row.retryOf !== null) &&
      !rootOf.has(row.dispatchId) &&
      !brokenCycleIds.has(row.dispatchId)
    ) {
      traceChainFromRow(row, rowsById, brokenCycleIds, rootOf, depthInChain)
    }
  }

  const chainNodeByDispatchId = new Map<string, string>()
  const chains: ChainSummary[] = []
  const grouped = partitionRowsForChains(
    rowsById,
    brokenCycleIds,
    rootOf,
    chains,
    chainNodeByDispatchId
  )
  for (const [rootId, members] of grouped) {
    const summary = buildChainSummary(rootId, members, rowsById, depthInChain)
    for (const member of members) {
      chainNodeByDispatchId.set(member.dispatchId, summary.nodeId)
    }
    chains.push(summary)
  }
  appendBrokenCycleSummaries(brokenCycleIds, rowsById, chains, chainNodeByDispatchId)
  return { chains, chainNodeByDispatchId }
}
