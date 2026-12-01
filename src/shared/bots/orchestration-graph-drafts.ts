import {
  breakParentCycles,
  findReviewTargetDispatchId,
  planChainParent,
  resolveSessionChainParent,
  type DispatchParentState,
  type DraftNode,
  type ResolvedParent
} from './orchestration-graph-parents'
import {
  buildSessionDispatchIndex,
  type SessionSearchIndex
} from './orchestration-graph-session-index'
import {
  collapseChains,
  compareText,
  deduplicateRowsById,
  type ChainSummary
} from './orchestration-graph-rows'
import { createdAtOf, finiteTimestamp, resolveDispatchStatus } from './orchestration-graph-status'
import {
  botNodeId,
  chatNodeId,
  emptyChatNodeId,
  OWNER_NODE_ID,
  UNKNOWN_PARENT_NODE_ID,
  type OrchestrationGraphBotInput,
  type OrchestrationGraphChatInput,
  type OrchestrationGraphInput,
  type OrchestrationGraphNodeKind
} from './orchestration-graph-types'

type IndexedInputs = {
  botEntries: { nodeId: string; bot: OrchestrationGraphBotInput }[]
  botNodeByRawId: Map<string, string>
  chatEntries: { nodeId: string; chat: OrchestrationGraphChatInput }[]
  chatBySessionId: Map<string, string>
  chains: ChainSummary[]
  chainNodeByDispatchId: Map<string, string>
  sessionIndex: Map<string, SessionSearchIndex>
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
    createdAt: null,
    lastActivityAt: null,
    itemRef: null,
    prUrl: null,
    pendingQuestion: null,
    reviewVerdict: null,
    reviewTargetDispatchId: null
  }
}

function allocateUniqueId(baseId: string, used: Set<string>): string {
  let candidate = baseId
  if (used.has(candidate)) {
    let suffix = 1
    while (used.has(`${baseId}#dup:${suffix}`)) {
      suffix += 1
    }
    candidate = `${baseId}#dup:${suffix}`
  }
  used.add(candidate)
  return candidate
}

function indexBots(bots: readonly OrchestrationGraphBotInput[]): {
  botEntries: { nodeId: string; bot: OrchestrationGraphBotInput }[]
  botNodeByRawId: Map<string, string>
} {
  const sorted = [...bots].sort((a, b) => compareText(a.id, b.id) || compareText(a.name, b.name))
  const used = new Set<string>()
  const botEntries: { nodeId: string; bot: OrchestrationGraphBotInput }[] = []
  const botNodeByRawId = new Map<string, string>()

  for (const bot of sorted) {
    const nodeId = allocateUniqueId(botNodeId(bot.id), used)
    botEntries.push({ nodeId, bot })
    if (!botNodeByRawId.has(bot.id)) {
      botNodeByRawId.set(bot.id, nodeId)
    }
  }
  return { botEntries, botNodeByRawId }
}

function indexChats(chats: readonly OrchestrationGraphChatInput[]): {
  chatEntries: { nodeId: string; chat: OrchestrationGraphChatInput }[]
  chatBySessionId: Map<string, string>
} {
  const sorted = [...chats].sort(
    (a, b) =>
      compareText(a.id, b.id) ||
      compareText(a.botId, b.botId) ||
      compareText(a.title, b.title) ||
      compareText(a.liveSessionId ?? '', b.liveSessionId ?? '')
  )
  const used = new Set<string>()
  const chatEntries: { nodeId: string; chat: OrchestrationGraphChatInput }[] = []
  const chatBySessionId = new Map<string, string>()

  for (const chat of sorted) {
    const baseId = chat.id.length > 0 ? chatNodeId(chat.id) : emptyChatNodeId(chat.botId)
    const nodeId = allocateUniqueId(baseId, used)
    chatEntries.push({ nodeId, chat })
    if (chat.id.length > 0 && !chatBySessionId.has(chat.id)) {
      chatBySessionId.set(chat.id, nodeId)
    }
  }
  for (const { nodeId, chat } of chatEntries) {
    if (chat.liveSessionId && !chatBySessionId.has(chat.liveSessionId)) {
      chatBySessionId.set(chat.liveSessionId, nodeId)
    }
  }
  return { chatEntries, chatBySessionId }
}

export function indexGraphInputs(input: OrchestrationGraphInput): IndexedInputs {
  const { botEntries, botNodeByRawId } = indexBots(input.bots)
  const { chatEntries, chatBySessionId } = indexChats(input.chats)
  const { chains, chainNodeByDispatchId } = collapseChains(deduplicateRowsById(input.rows))
  const sessionIndex = buildSessionDispatchIndex(chains)
  return {
    botEntries,
    botNodeByRawId,
    chatEntries,
    chatBySessionId,
    chains,
    chainNodeByDispatchId,
    sessionIndex
  }
}

function toDispatchDraft(
  chain: ChainSummary,
  parent: ResolvedParent,
  chainNodeByDispatchId: ReadonlyMap<string, string>
): DraftNode {
  const isReviewer = (chain.latest.reviewOfDispatchId ?? chain.root.reviewOfDispatchId) !== null
  return {
    id: chain.nodeId,
    kind: isReviewer ? 'reviewer' : 'worker',
    parentId: parent.parentId,
    edgeKind: parent.edgeKind,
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
    createdAt: createdAtOf(chain.latest),
    lastActivityAt: finiteTimestamp(chain.latest.lastActivityAt),
    itemRef: chain.itemRef,
    prUrl: chain.prUrl,
    pendingQuestion: chain.latest.pendingQuestion,
    reviewVerdict: isReviewer ? chain.latest.reviewVerdict : null,
    reviewTargetDispatchId: findReviewTargetDispatchId(
      chain,
      parent.parentId,
      parent.edgeKind,
      chainNodeByDispatchId
    )
  }
}

function addContainerDrafts(allNodes: Map<string, DraftNode>, indexed: IndexedInputs): boolean {
  let hasUnknownParent = false
  allNodes.set(
    OWNER_NODE_ID,
    makeContainerDraft(OWNER_NODE_ID, 'owner', null, OWNER_NODE_ID, null, null)
  )
  for (const { nodeId, bot } of indexed.botEntries) {
    allNodes.set(
      nodeId,
      makeContainerDraft(nodeId, 'bot', OWNER_NODE_ID, bot.name, bot.agent, bot.model)
    )
  }
  for (const { nodeId, chat } of indexed.chatEntries) {
    const parentId = indexed.botNodeByRawId.get(chat.botId) ?? UNKNOWN_PARENT_NODE_ID
    if (parentId === UNKNOWN_PARENT_NODE_ID) {
      hasUnknownParent = true
    }
    allNodes.set(nodeId, makeContainerDraft(nodeId, 'chat', parentId, chat.title, null, null))
  }
  return hasUnknownParent
}

type PendingSessionChain = {
  chain: ChainSummary
  startIndex: number
  createdAt: number
}

function resolvePendingSessionDrafts(
  pendingSession: PendingSessionChain[],
  allNodes: Map<string, DraftNode>,
  indexed: IndexedInputs,
  parentState: DispatchParentState
): boolean {
  let hasUnknownParent = false
  if (pendingSession.length > 1) {
    pendingSession.sort(
      (a, b) => a.createdAt - b.createdAt || compareText(a.chain.nodeId, b.chain.nodeId)
    )
  }
  for (const item of pendingSession) {
    const resolved = resolveSessionChainParent(
      item.chain,
      item.startIndex,
      indexed.chainNodeByDispatchId,
      indexed.chatBySessionId,
      indexed.sessionIndex,
      parentState
    )
    allNodes.set(
      item.chain.nodeId,
      toDispatchDraft(item.chain, resolved, indexed.chainNodeByDispatchId)
    )
    if (resolved.parentId === UNKNOWN_PARENT_NODE_ID) {
      hasUnknownParent = true
    } else if (resolved.isDispatchParent) {
      parentState.parents.set(item.chain.nodeId, resolved.parentId)
      parentState.targets.add(resolved.parentId)
    }
  }
  return hasUnknownParent
}

function addDispatchDrafts(allNodes: Map<string, DraftNode>, indexed: IndexedInputs): boolean {
  const parentState: DispatchParentState = { parents: new Map(), targets: new Set() }
  const pendingSession: PendingSessionChain[] = []
  let hasUnknownParent = false

  for (const chain of indexed.chains) {
    const plan = planChainParent(
      chain,
      indexed.chainNodeByDispatchId,
      indexed.chatBySessionId,
      indexed.sessionIndex
    )
    if (plan.kind === 'resolved') {
      allNodes.set(chain.nodeId, toDispatchDraft(chain, plan, indexed.chainNodeByDispatchId))
      if (plan.isDispatchParent) {
        parentState.parents.set(chain.nodeId, plan.parentId)
        parentState.targets.add(plan.parentId)
      } else if (plan.parentId === UNKNOWN_PARENT_NODE_ID) {
        hasUnknownParent = true
      }
    } else {
      pendingSession.push({ chain, startIndex: plan.startIndex, createdAt: plan.createdAt })
    }
  }

  return (
    resolvePendingSessionDrafts(pendingSession, allNodes, indexed, parentState) || hasUnknownParent
  )
}

export function buildDraftNodes(indexed: IndexedInputs): Map<string, DraftNode> {
  const allNodes = new Map<string, DraftNode>()
  let hasUnknownParent = addContainerDrafts(allNodes, indexed)
  if (addDispatchDrafts(allNodes, indexed)) {
    hasUnknownParent = true
  }
  const cycleOverrides = breakParentCycles(allNodes)
  for (const [id, override] of cycleOverrides) {
    const existing = allNodes.get(id)
    if (existing) {
      allNodes.set(id, { ...existing, ...override })
      hasUnknownParent = true
    }
  }
  if (hasUnknownParent) {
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
  return allNodes
}
