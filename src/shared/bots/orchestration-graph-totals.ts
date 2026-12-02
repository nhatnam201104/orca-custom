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

function isDigitChar(code: number): boolean {
  return code >= 48 && code <= 57
}

function compareDigitRuns(a: string, b: string): number {
  const ta = a.replace(/^0+/, '')
  const tb = b.replace(/^0+/, '')
  if (ta.length !== tb.length) {
    return ta.length - tb.length
  }
  return compareText(ta, tb) || a.length - b.length
}

function compareNaturalText(a: string, b: string): number {
  let i = 0
  let j = 0
  while (i < a.length && j < b.length) {
    const ca = a.charCodeAt(i)
    const cb = b.charCodeAt(j)
    if (isDigitChar(ca) && isDigitChar(cb)) {
      let ei = i
      while (ei < a.length && isDigitChar(a.charCodeAt(ei))) {
        ei += 1
      }
      let ej = j
      while (ej < b.length && isDigitChar(b.charCodeAt(ej))) {
        ej += 1
      }
      const diff = compareDigitRuns(a.slice(i, ei), b.slice(j, ej))
      if (diff !== 0) {
        return diff
      }
      i = ei
      j = ej
      continue
    }
    if (ca !== cb) {
      return ca - cb
    }
    i += 1
    j += 1
  }
  return a.length - b.length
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
    if (list.length > 1) {
      list.sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || compareNaturalText(a.id, b.id))
    }
  }
  return childrenByParent
}

function isNewerReview(
  candidate: DraftNode,
  candTargetsTip: boolean,
  current: DraftNode,
  currTargetsTip: boolean
): boolean {
  if (candTargetsTip !== currTargetsTip) {
    return candTargetsTip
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
    const current = latestByTarget.get(node.parentId)
    if (current === undefined) {
      latestByTarget.set(node.parentId, node)
      continue
    }
    const tipId = allNodes.get(node.parentId)?.latestDispatchId ?? null
    if (
      isNewerReview(
        node,
        tipId !== null && node.reviewTargetDispatchId === tipId,
        current,
        tipId !== null && current.reviewTargetDispatchId === tipId
      )
    ) {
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

function makeOwnTotals(node: DraftNode, activeFailReviews: ReadonlySet<string>): SubtreeTotals {
  const isDispatch = node.kind === 'worker' || node.kind === 'reviewer'
  return {
    running: isDispatch && isRunningStatus(node.status) ? 1 : 0,
    attention:
      isDispatch &&
      (node.status === 'asking' || node.status === 'failed' || activeFailReviews.has(node.id))
        ? 1
        : 0,
    dispatchCount: isDispatch ? 1 : 0,
    maxPhaseIndex: isDispatch ? phaseIndexOf(node.phase) : null
  }
}

function aggregateNodeTotals(
  node: DraftNode,
  children: readonly DraftNode[],
  totalsById: ReadonlyMap<string, SubtreeTotals>,
  activeFailReviews: ReadonlySet<string>
): SubtreeTotals {
  const own = makeOwnTotals(node, activeFailReviews)
  let { running, attention, dispatchCount, maxPhaseIndex } = own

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
  const root = allNodes.get(OWNER_NODE_ID)
  if (!root) {
    return totalsById
  }
  const stackNodes: DraftNode[] = [root]
  const stackExpanded: boolean[] = [false]

  while (stackNodes.length > 0) {
    const node = stackNodes.pop()
    const expanded = stackExpanded.pop()
    if (node === undefined) {
      continue
    }
    const children = childrenByParent.get(node.id)
    if (children === undefined) {
      totalsById.set(node.id, makeOwnTotals(node, activeFailReviews))
      continue
    }
    if (!expanded) {
      stackNodes.push(node)
      stackExpanded.push(true)
      for (const child of children) {
        stackNodes.push(child)
        stackExpanded.push(false)
      }
      continue
    }
    totalsById.set(node.id, aggregateNodeTotals(node, children, totalsById, activeFailReviews))
  }

  return totalsById
}
