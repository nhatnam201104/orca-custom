import {
  breakParentCycles,
  resolveChainParent,
  resolveDirectRefParent,
  type DraftNode,
  type ParentOverride
} from './orchestration-graph-parents'
import {
  buildSessionDispatchIndex,
  type SessionSearchIndex
} from './orchestration-graph-session-index'
import {
  collapseChains,
  compareText,
  deduplicateRows,
  type ChainSummary
} from './orchestration-graph-rows'
import { createdAtOf, finiteTimestamp, resolveDispatchStatus } from './orchestration-graph-status'
import {
  botNodeId,
  chatNodeId,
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
    reviewVerdict: null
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
    const baseId =
      chat.id.length > 0 ? chatNodeId(chat.id) : `chat:#empty:${encodeURIComponent(chat.botId)}`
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
  const { chains, chainNodeByDispatchId } = collapseChains(deduplicateRows(input.rows))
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

function buildDispatchDrafts(indexed: IndexedInputs): Map<string, DraftNode> {
  const directOverrides = new Map<string, ParentOverride | null>()
  const directRefParents = new Map<string, string>()
  for (const chain of indexed.chains) {
    const direct = resolveDirectRefParent(chain, indexed.chainNodeByDispatchId)
    directOverrides.set(chain.nodeId, direct)
    if (direct && direct.parentId !== UNKNOWN_PARENT_NODE_ID) {
      directRefParents.set(chain.nodeId, direct.parentId)
    }
  }

  const dispatchNodes = new Map<string, DraftNode>()
  for (const chain of indexed.chains) {
    const isReviewer = (chain.latest.reviewOfDispatchId ?? chain.root.reviewOfDispatchId) !== null
    const { parentId, edgeKind } = resolveChainParent(
      chain,
      directOverrides.get(chain.nodeId) ?? null,
      indexed.sessionIndex,
      indexed.chatBySessionId,
      directRefParents
    )
    dispatchNodes.set(chain.nodeId, {
      id: chain.nodeId,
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
      createdAt: createdAtOf(chain.latest),
      lastActivityAt: finiteTimestamp(chain.latest.lastActivityAt),
      itemRef: chain.itemRef,
      prUrl: chain.prUrl,
      pendingQuestion: chain.latest.pendingQuestion,
      reviewVerdict: isReviewer ? chain.latest.reviewVerdict : null
    })
  }
  return dispatchNodes
}

export function buildDraftNodes(indexed: IndexedInputs): Map<string, DraftNode> {
  const dispatchNodes = buildDispatchDrafts(indexed)
  const cycleOverrides = breakParentCycles(dispatchNodes)
  const allNodes = new Map<string, DraftNode>()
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
    allNodes.set(nodeId, makeContainerDraft(nodeId, 'chat', parentId, chat.title, null, null))
  }
  for (const [id, node] of dispatchNodes) {
    const override = cycleOverrides.get(id)
    allNodes.set(id, override ? { ...node, ...override } : node)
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
  return allNodes
}
