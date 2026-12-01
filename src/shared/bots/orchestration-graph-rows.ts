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

export function deduplicateRows(rows: readonly OrchestrationGraphRow[]): OrchestrationGraphRow[] {
  const byId = new Map<string, OrchestrationGraphRow>()
  for (const row of rows) {
    const existing = byId.get(row.dispatchId)
    if (!existing || isBetterDuplicate(row, existing)) {
      byId.set(row.dispatchId, row)
    }
  }
  return [...byId.values()].sort((a, b) => compareText(a.dispatchId, b.dispatchId))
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

function buildChainSummary(
  rootId: string,
  members: OrchestrationGraphRow[],
  rowsById: ReadonlyMap<string, OrchestrationGraphRow>,
  depthInChain: ReadonlyMap<string, number>
): ChainSummary {
  const root = rowsById.get(rootId) ?? members[0]
  const orderedTipFirst = [...members].sort(
    (a, b) =>
      (depthInChain.get(b.dispatchId) ?? 0) - (depthInChain.get(a.dispatchId) ?? 0) ||
      finiteTimestamp(b.lastActivityAt) - finiteTimestamp(a.lastActivityAt) ||
      createdAtOf(b) - createdAtOf(a) ||
      compareText(b.dispatchId, a.dispatchId)
  )
  const latest = orderedTipFirst[0]
  return {
    id: rootId,
    nodeId: dispatchNodeId(rootId),
    root,
    latest,
    members,
    phase: orderedTipFirst.find((entry) => entry.phase !== null)?.phase ?? null,
    prUrl: orderedTipFirst.find((entry) => entry.prUrl !== null)?.prUrl ?? null,
    itemRef: orderedTipFirst.find((entry) => entry.itemRef !== null)?.itemRef ?? null,
    brokenCycle: false
  }
}

function groupNonCyclicRows(
  rows: readonly OrchestrationGraphRow[],
  brokenCycleIds: ReadonlySet<string>,
  rootOf: ReadonlyMap<string, string>
): Map<string, OrchestrationGraphRow[]> {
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
  return grouped
}

export function collapseChains(rows: readonly OrchestrationGraphRow[]): {
  chains: ChainSummary[]
  chainNodeByDispatchId: Map<string, string>
} {
  const rowsById = new Map(rows.map((row) => [row.dispatchId, row]))
  const brokenCycleIds = new Set<string>()
  const rootOf = new Map<string, string>()
  const depthInChain = new Map<string, number>()

  for (const row of rows) {
    if (!rootOf.has(row.dispatchId) && !brokenCycleIds.has(row.dispatchId)) {
      traceChainFromRow(row, rowsById, brokenCycleIds, rootOf, depthInChain)
    }
  }

  const grouped = groupNonCyclicRows(rows, brokenCycleIds, rootOf)
  const chainNodeByDispatchId = new Map<string, string>()
  const chains: ChainSummary[] = []

  for (const [rootId, members] of grouped) {
    const summary = buildChainSummary(rootId, members, rowsById, depthInChain)
    for (const member of members) {
      chainNodeByDispatchId.set(member.dispatchId, summary.nodeId)
    }
    chains.push(summary)
  }

  for (const id of [...brokenCycleIds].sort(compareText)) {
    const row = rowsById.get(id)
    if (!row) {
      continue
    }
    const nodeId = dispatchNodeId(row.dispatchId)
    chainNodeByDispatchId.set(row.dispatchId, nodeId)
    chains.push({
      id: row.dispatchId,
      nodeId,
      root: row,
      latest: row,
      members: [row],
      phase: row.phase,
      prUrl: row.prUrl,
      itemRef: row.itemRef,
      brokenCycle: true
    })
  }

  return { chains, chainNodeByDispatchId }
}
