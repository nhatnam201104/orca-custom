import type { DraftNode } from './orchestration-graph-parents'
import { compareText } from './orchestration-graph-rows'
import { isRunningStatus, phaseIndexOf } from './orchestration-graph-status'
import { OWNER_NODE_ID, type OrchestrationGraphNodeKind } from './orchestration-graph-types'

const KIND_ORDER: Record<OrchestrationGraphNodeKind, number> = {
  owner: 0,
  bot: 1,
  chat: 2,
  worker: 3,
  reviewer: 4,
  group: 5
}

export type SubtreeTotals = {
  running: number
  attention: number
  dispatchCount: number
  maxPhaseIndex: number | null
}

export function buildChildrenIndex(
  allNodes: ReadonlyMap<string, DraftNode>
): Map<string, DraftNode[]> {
  const childrenByParent = new Map<string, DraftNode[]>()
  for (const node of allNodes.values()) {
    if (node.parentId === null) {
      continue
    }
    const list = childrenByParent.get(node.parentId)
    if (list) {
      list.push(node)
    } else {
      childrenByParent.set(node.parentId, [node])
    }
  }
  for (const list of childrenByParent.values()) {
    list.sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || compareText(a.id, b.id))
  }
  return childrenByParent
}

function isNewerReview(candidate: DraftNode, current: DraftNode | undefined): boolean {
  if (!current) {
    return true
  }
  const candCreated = candidate.createdAt ?? 0
  const currCreated = current.createdAt ?? 0
  if (candCreated !== currCreated) {
    return candCreated > currCreated
  }
  const candActivity = candidate.lastActivityAt ?? 0
  const currActivity = current.lastActivityAt ?? 0
  if (candActivity !== currActivity) {
    return candActivity > currActivity
  }
  return compareText(candidate.id, current.id) > 0
}

function findActiveFailReviewIds(allNodes: ReadonlyMap<string, DraftNode>): Set<string> {
  const latestByTarget = new Map<string, DraftNode>()
  const activeFails = new Set<string>()

  for (const node of allNodes.values()) {
    if (node.kind !== 'reviewer' || (node.status !== 'pass' && node.status !== 'fail')) {
      continue
    }
    if (node.edgeKind !== 'review' || node.parentId === null) {
      if (node.status === 'fail') {
        activeFails.add(node.id)
      }
      continue
    }
    if (isNewerReview(node, latestByTarget.get(node.parentId))) {
      latestByTarget.set(node.parentId, node)
    }
  }

  for (const winner of latestByTarget.values()) {
    if (winner.status === 'fail') {
      activeFails.add(winner.id)
    }
  }
  return activeFails
}

function aggregateNodeTotals(
  node: DraftNode,
  children: readonly DraftNode[],
  totalsById: ReadonlyMap<string, SubtreeTotals>,
  activeFailReviews: ReadonlySet<string>
): SubtreeTotals {
  const isDispatch = node.kind === 'worker' || node.kind === 'reviewer'
  let running = isDispatch && isRunningStatus(node.status) ? 1 : 0
  let attention =
    isDispatch &&
    (node.status === 'asking' || node.status === 'failed' || activeFailReviews.has(node.id))
      ? 1
      : 0
  let dispatchCount = isDispatch ? 1 : 0
  let maxPhaseIndex = isDispatch ? phaseIndexOf(node.phase) : null

  for (const child of children) {
    const childTotals = totalsById.get(child.id)
    if (!childTotals) {
      continue
    }
    running += childTotals.running
    attention += childTotals.attention
    dispatchCount += childTotals.dispatchCount
    if (childTotals.maxPhaseIndex !== null) {
      maxPhaseIndex =
        maxPhaseIndex === null
          ? childTotals.maxPhaseIndex
          : Math.max(maxPhaseIndex, childTotals.maxPhaseIndex)
    }
  }

  return { running, attention, dispatchCount, maxPhaseIndex }
}

export function computeSubtreeTotals(
  allNodes: ReadonlyMap<string, DraftNode>,
  childrenByParent: ReadonlyMap<string, readonly DraftNode[]>
): Map<string, SubtreeTotals> {
  const activeFailReviews = findActiveFailReviewIds(allNodes)
  const totalsById = new Map<string, SubtreeTotals>()
  const stackIds: string[] = [OWNER_NODE_ID]
  const stackExpanded: boolean[] = [false]

  while (stackIds.length > 0) {
    const id = stackIds.pop()
    const expanded = stackExpanded.pop()
    if (id === undefined) {
      continue
    }
    const node = allNodes.get(id)
    if (!node) {
      continue
    }
    const children = childrenByParent.get(id) ?? []
    if (!expanded) {
      stackIds.push(id)
      stackExpanded.push(true)
      for (const child of children) {
        stackIds.push(child.id)
        stackExpanded.push(false)
      }
      continue
    }
    totalsById.set(id, aggregateNodeTotals(node, children, totalsById, activeFailReviews))
  }

  return totalsById
}
