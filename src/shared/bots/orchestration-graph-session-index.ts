import { compareText, type ChainSummary } from './orchestration-graph-rows'
import { createdAtOf, finiteTimestamp, isLiveRowState } from './orchestration-graph-status'

export type SessionDispatchCandidate = {
  nodeId: string
  createdAt: number
  lastActivityAt: number
  live: boolean
}

export type SessionSearchIndex = {
  candidates: SessionDispatchCandidate[]
  prevDiffNode: Int32Array
  treeSize: number
  maxEndTimeTree: Float64Array
}

function buildSearchEntry(rawCandidates: SessionDispatchCandidate[]): SessionSearchIndex {
  const candidates = [...rawCandidates].sort(
    (a, b) =>
      a.createdAt - b.createdAt ||
      a.lastActivityAt - b.lastActivityAt ||
      compareText(a.nodeId, b.nodeId)
  )
  const count = candidates.length
  const prevDiffNode = new Int32Array(count)
  prevDiffNode[0] = -1
  for (let i = 1; i < count; i += 1) {
    prevDiffNode[i] =
      candidates[i].nodeId === candidates[i - 1].nodeId ? prevDiffNode[i - 1] : i - 1
  }
  let treeSize = 1
  while (treeSize < count) {
    treeSize *= 2
  }
  const maxEndTimeTree = new Float64Array(treeSize * 2)
  maxEndTimeTree.fill(Number.NEGATIVE_INFINITY)
  for (let i = 0; i < count; i += 1) {
    const candidate = candidates[i]
    maxEndTimeTree[treeSize + i] = candidate.live
      ? Number.POSITIVE_INFINITY
      : candidate.lastActivityAt
  }
  for (let p = treeSize - 1; p >= 1; p -= 1) {
    maxEndTimeTree[p] = Math.max(maxEndTimeTree[p * 2], maxEndTimeTree[p * 2 + 1])
  }
  return { candidates, prevDiffNode, treeSize, maxEndTimeTree }
}

export function buildSessionDispatchIndex(
  chains: readonly ChainSummary[]
): Map<string, SessionSearchIndex> {
  const raw = new Map<string, SessionDispatchCandidate[]>()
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
      const list = raw.get(member.assigneeSessionId)
      if (list) {
        list.push(entry)
      } else {
        raw.set(member.assigneeSessionId, [entry])
      }
    }
  }
  const index = new Map<string, SessionSearchIndex>()
  for (const [sessionId, list] of raw) {
    index.set(sessionId, buildSearchEntry(list))
  }
  return index
}

function upperBoundByCreatedAt(
  candidates: readonly SessionDispatchCandidate[],
  targetCreatedAt: number
): number {
  let lo = 0
  let hi = candidates.length - 1
  let ans = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (candidates[mid].createdAt <= targetCreatedAt) {
      ans = mid
      lo = mid + 1
    } else {
      hi = mid - 1
    }
  }
  return ans
}

function queryRightmostAtLeast(
  tree: Float64Array,
  treeSize: number,
  limit: number,
  target: number
): number {
  if (limit < 0) {
    return -1
  }
  let p = treeSize + limit
  while (true) {
    if (tree[p] >= target) {
      while (p < treeSize) {
        p = tree[p * 2 + 1] >= target ? p * 2 + 1 : p * 2
      }
      return p - treeSize
    }
    while (p > 1 && (p & 1) === 0) {
      p >>= 1
    }
    if (p === 1) {
      return -1
    }
    p -= 1
  }
}

function isRefDescendant(
  candidateNodeId: string,
  selfNodeId: string,
  directRefParents: ReadonlyMap<string, string>
): boolean {
  let cur: string | undefined = directRefParents.get(candidateNodeId)
  if (!cur) {
    return false
  }
  const seen = new Set<string>()
  while (cur && !seen.has(cur)) {
    if (cur === selfNodeId) {
      return true
    }
    seen.add(cur)
    cur = directRefParents.get(cur)
  }
  return false
}

export function pickSessionParent(
  search: SessionSearchIndex | undefined,
  selfNodeId: string,
  childCreatedAt: number,
  directRefParents: ReadonlyMap<string, string>
): SessionDispatchCandidate | null {
  if (!search) {
    return null
  }
  const upper = upperBoundByCreatedAt(search.candidates, childCreatedAt)
  if (upper < 0) {
    return null
  }
  let limit = upper
  while (limit >= 0) {
    const idx = queryRightmostAtLeast(search.maxEndTimeTree, search.treeSize, limit, childCreatedAt)
    if (idx < 0) {
      break
    }
    const candidate = search.candidates[idx]
    if (candidate.nodeId === selfNodeId) {
      limit = search.prevDiffNode[idx]
      continue
    }
    if (isRefDescendant(candidate.nodeId, selfNodeId, directRefParents)) {
      limit = idx - 1
      continue
    }
    return candidate
  }
  let cursor = upper
  while (cursor >= 0) {
    const candidate = search.candidates[cursor]
    if (candidate.nodeId === selfNodeId) {
      cursor = search.prevDiffNode[cursor]
      continue
    }
    if (isRefDescendant(candidate.nodeId, selfNodeId, directRefParents)) {
      cursor -= 1
      continue
    }
    return candidate
  }
  return null
}
