import {
  buildLiveSessionDispatchIndex,
  breakParentCycles,
  collapseChains,
  compareText,
  deduplicateRows,
  resolveChainParent,
  type DraftNode
} from './orchestration-graph-chains'
import {
  isAttentionStatus,
  isRunningStatus,
  phaseIndexOf,
  resolveDispatchStatus
} from './orchestration-graph-status'
import {
  ORCHESTRATION_PHASES,
  OWNER_NODE_ID,
  UNKNOWN_PARENT_NODE_ID,
  type OrchestrationGraph,
  type OrchestrationGraphEdge,
  type OrchestrationGraphInput,
  type OrchestrationGraphNode,
  type OrchestrationGraphNodeKind,
  type OrchestrationGraphNodeStatus,
  type OrchestrationPhase
} from './orchestration-graph-types'

export {
  ORCHESTRATION_PHASES,
  OWNER_NODE_ID,
  UNKNOWN_PARENT_NODE_ID,
  type OrchestrationGraph,
  type OrchestrationGraphAggregates,
  type OrchestrationGraphBotInput,
  type OrchestrationGraphChatInput,
  type OrchestrationGraphEdge,
  type OrchestrationGraphEdgeKind,
  type OrchestrationGraphInput,
  type OrchestrationGraphNode,
  type OrchestrationGraphNodeKind,
  type OrchestrationGraphNodeStatus,
  type OrchestrationGraphRow,
  type OrchestrationGraphRowState,
  type OrchestrationPhase,
  type OrchestrationReviewVerdict
} from './orchestration-graph-types'

const KIND_ORDER: Record<OrchestrationGraphNodeKind, number> = {
  owner: 0,
  bot: 1,
  chat: 2,
  worker: 3,
  reviewer: 4,
  group: 5
}

type SubtreeTotals = {
  running: number
  attention: number
  maxPhaseIndex: number | null
}

function makeContainerDraft(
  id: string,
  kind: OrchestrationGraphNodeKind,
  parentId: string | null,
  label: string,
  agent: string | null,
  model: string | null
): DraftNode {
  return {
    id,
    kind,
    parentId,
    edgeKind: parentId === null ? null : 'delegate',
    label,
    agent,
    model,
    status: 'idle',
    phase: null,
    attempts: 0,
    dispatchId: null,
    latestDispatchId: null,
    role: null,
    progressNote: null,
    lastActivityAt: null,
    itemRef: null,
    prUrl: null,
    pendingQuestion: null,
    reviewVerdict: null
  }
}

export function buildOrchestrationGraph(input: OrchestrationGraphInput): OrchestrationGraph {
  const sortedBots = [...input.bots].sort((a, b) => compareText(a.id, b.id))
  const botsById = new Map(sortedBots.map((bot) => [bot.id, bot]))

  const sortedChats = [...input.chats].sort((a, b) => compareText(a.id, b.id))
  const chatBySessionId = new Map<string, string>()
  for (const chat of sortedChats) {
    chatBySessionId.set(chat.id, chat.id)
  }
  for (const chat of sortedChats) {
    if (chat.liveSessionId && !chatBySessionId.has(chat.liveSessionId)) {
      chatBySessionId.set(chat.liveSessionId, chat.id)
    }
  }

  const { chains, chainRootByDispatchId } = collapseChains(deduplicateRows(input.rows))
  const liveSessionIndex = buildLiveSessionDispatchIndex(chains)

  const dispatchNodes = new Map<string, DraftNode>()
  for (const chain of chains) {
    const isReviewer = (chain.latest.reviewOfDispatchId ?? chain.root.reviewOfDispatchId) !== null
    const { parentId, edgeKind } = resolveChainParent(
      chain,
      chainRootByDispatchId,
      liveSessionIndex,
      chatBySessionId
    )
    dispatchNodes.set(chain.id, {
      id: chain.id,
      kind: isReviewer ? 'reviewer' : 'worker',
      parentId,
      edgeKind,
      label: chain.root.title || chain.latest.title,
      agent: chain.latest.agent,
      model: chain.latest.model,
      status: resolveDispatchStatus(chain.latest, isReviewer),
      phase: chain.phase,
      attempts: chain.members.length,
      dispatchId: chain.root.dispatchId,
      latestDispatchId: chain.latest.dispatchId,
      role: chain.latest.role ?? chain.root.role ?? null,
      progressNote: chain.latest.progressNote,
      lastActivityAt: chain.latest.lastActivityAt,
      itemRef: chain.itemRef,
      prUrl: chain.prUrl,
      pendingQuestion: chain.latest.pendingQuestion,
      reviewVerdict: chain.latest.reviewVerdict
    })
  }

  breakParentCycles(dispatchNodes)

  const allNodes = new Map<string, DraftNode>()
  allNodes.set(
    OWNER_NODE_ID,
    makeContainerDraft(OWNER_NODE_ID, 'owner', null, OWNER_NODE_ID, null, null)
  )
  for (const bot of sortedBots) {
    allNodes.set(
      bot.id,
      makeContainerDraft(bot.id, 'bot', OWNER_NODE_ID, bot.name, bot.agent, bot.model)
    )
  }
  for (const chat of sortedChats) {
    const parentId = botsById.has(chat.botId) ? chat.botId : UNKNOWN_PARENT_NODE_ID
    allNodes.set(chat.id, makeContainerDraft(chat.id, 'chat', parentId, chat.title, null, null))
  }
  for (const [id, node] of dispatchNodes) {
    allNodes.set(id, node)
  }

  if ([...allNodes.values()].some((node) => node.parentId === UNKNOWN_PARENT_NODE_ID)) {
    allNodes.set(
      UNKNOWN_PARENT_NODE_ID,
      makeContainerDraft(
        UNKNOWN_PARENT_NODE_ID,
        'group',
        OWNER_NODE_ID,
        UNKNOWN_PARENT_NODE_ID,
        null,
        null
      )
    )
  }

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

  const totalsById = new Map<string, SubtreeTotals>()

  function computeTotals(nodeId: string): SubtreeTotals {
    const node = allNodes.get(nodeId)!
    const children = childrenByParent.get(nodeId) ?? []
    const isDispatch = node.kind === 'worker' || node.kind === 'reviewer'
    let running = isDispatch && isRunningStatus(node.status) ? 1 : 0
    let attention = isDispatch && isAttentionStatus(node.status, node.reviewVerdict) ? 1 : 0
    let maxPhaseIndex = isDispatch ? phaseIndexOf(node.phase) : null

    for (const child of children) {
      const childTotals = computeTotals(child.id)
      running += childTotals.running
      attention += childTotals.attention
      if (childTotals.maxPhaseIndex !== null) {
        maxPhaseIndex =
          maxPhaseIndex === null
            ? childTotals.maxPhaseIndex
            : Math.max(maxPhaseIndex, childTotals.maxPhaseIndex)
      }
    }

    const totals = { running, attention, maxPhaseIndex }
    totalsById.set(nodeId, totals)
    return totals
  }

  computeTotals(OWNER_NODE_ID)

  const nodes: OrchestrationGraphNode[] = []
  const edges: OrchestrationGraphEdge[] = []

  function emit(nodeId: string, depth: number): void {
    const draft = allNodes.get(nodeId)!
    const children = childrenByParent.get(nodeId) ?? []
    const totals = totalsById.get(nodeId)!
    const isContainer =
      draft.kind === 'owner' ||
      draft.kind === 'bot' ||
      draft.kind === 'chat' ||
      draft.kind === 'group'

    const status: OrchestrationGraphNodeStatus = isContainer
      ? totals.running > 0
        ? 'working'
        : totals.attention > 0
          ? 'failed'
          : children.length > 0
            ? 'completed'
            : 'idle'
      : draft.status

    const phase: OrchestrationPhase | null =
      draft.kind === 'chat'
        ? totals.maxPhaseIndex !== null
          ? ORCHESTRATION_PHASES[totals.maxPhaseIndex]
          : null
        : draft.phase

    nodes.push({
      id: draft.id,
      kind: draft.kind,
      parentId: draft.parentId,
      label: draft.label,
      agent: draft.agent,
      model: draft.model,
      status,
      phase,
      aggregates: {
        running: totals.running,
        attention: totals.attention,
        phaseIndex: phaseIndexOf(phase),
        gate: phase === 'approve'
      },
      depth,
      attempts: draft.attempts,
      dispatchId: draft.dispatchId,
      latestDispatchId: draft.latestDispatchId,
      role: draft.role,
      progressNote: draft.progressNote,
      lastActivityAt: draft.lastActivityAt,
      itemRef: draft.itemRef,
      prUrl: draft.prUrl,
      pendingQuestion: draft.pendingQuestion,
      reviewVerdict: draft.reviewVerdict
    })

    if (draft.parentId !== null && draft.edgeKind !== null) {
      edges.push({ from: draft.parentId, to: draft.id, kind: draft.edgeKind })
    }

    for (const child of children) {
      emit(child.id, depth + 1)
    }
  }

  emit(OWNER_NODE_ID, 0)

  return { nodes, edges }
}
