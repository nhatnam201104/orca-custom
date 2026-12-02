import type { Bot } from '../../../../../shared/bot-types'
import type { BotChatTreeChat, BotChatTreeWorker } from '../../../../../shared/bots/bot-chat-tree'
import {
  buildOrchestrationGraph,
  chatNodeId,
  type OrchestrationGraph,
  type OrchestrationGraphInput,
  type OrchestrationGraphNode,
  type OrchestrationGraphRow,
  type OrchestrationGraphRowState
} from '../../../../../shared/bots/orchestration-graph-model'
import { emptyChatNodeId } from '../../../../../shared/bots/orchestration-graph-types'
import type { OrchestrationDrawerAttempt } from './orchestration-node-drawer-model'

function mapChatWorkerState(state: BotChatTreeWorker['state']): OrchestrationGraphRowState {
  switch (state) {
    case 'running':
    case 'asking-bot':
      return 'working'
    case 'needs-you':
      return 'asking'
    case 'unreachable':
      return 'unverifiable'
    case 'done':
      return 'completed'
    case 'failed':
      return 'failed'
  }
}

export function chatTreeWorkerRowId(worker: BotChatTreeWorker): string {
  return worker.dispatchId ?? worker.key
}

function toGraphRow(worker: BotChatTreeWorker): OrchestrationGraphRow {
  return {
    dispatchId: chatTreeWorkerRowId(worker),
    creatorDispatchId: worker.creatorDispatchId ?? null,
    creatorSessionId: worker.creatorSessionId ?? null,
    assigneeSessionId: worker.assigneeSessionId ?? null,
    depth: worker.depth,
    agent: worker.agent ?? null,
    model: worker.model,
    state: mapChatWorkerState(worker.state),
    title: worker.title,
    progressNote: worker.progressNote,
    createdAt: worker.createdAt,
    lastActivityAt: worker.lastActivityAt,
    phase: worker.phase ?? null,
    reviewOfDispatchId: worker.reviewOfDispatchId ?? null,
    reviewVerdict: worker.reviewVerdict ?? null,
    itemRef: worker.itemRef ?? null,
    prUrl: worker.prUrl ?? null,
    pendingQuestion: worker.state === 'needs-you' ? (worker.pendingQuestion ?? null) : null,
    followUpOf: worker.followUpOf ?? null,
    retryOf: worker.retryOf ?? null
  }
}

export function botChatTreeToOrchestrationInput(
  bot: Pick<Bot, 'id' | 'name' | 'agent'>,
  chats: readonly BotChatTreeChat[]
): OrchestrationGraphInput {
  const rows: OrchestrationGraphRow[] = []
  for (const chat of chats) {
    for (const worker of chat.running) {
      rows.push(toGraphRow(worker))
    }
    for (const worker of chat.finished) {
      rows.push(toGraphRow(worker))
    }
  }
  return {
    bots: [{ id: bot.id, name: bot.name, agent: bot.agent, model: null }],
    chats: chats.map((chat) => ({
      id: chat.chatId,
      botId: bot.id,
      title: chat.title,
      liveSessionId: chat.liveSessionId ?? null
    })),
    rows
  }
}

export function indexChatTreeWorkers(
  chats: readonly BotChatTreeChat[]
): Map<string, BotChatTreeWorker> {
  const index = new Map<string, BotChatTreeWorker>()
  for (const chat of chats) {
    for (const worker of chat.running) {
      index.set(chatTreeWorkerRowId(worker), worker)
    }
    for (const worker of chat.finished) {
      index.set(chatTreeWorkerRowId(worker), worker)
    }
  }
  return index
}

export function collectChatTreeWorkerChain(
  index: ReadonlyMap<string, BotChatTreeWorker>,
  tipDispatchId: string | null
): BotChatTreeWorker[] {
  const chain: BotChatTreeWorker[] = []
  const seen = new Set<string>()
  let id = tipDispatchId
  while (id !== null && !seen.has(id)) {
    const row = index.get(id)
    if (!row) {
      break
    }
    seen.add(id)
    chain.push(row)
    id = row.followUpOf ?? row.retryOf ?? null
  }
  return chain.toReversed()
}

export function chatTreeWorkerForNode(
  index: ReadonlyMap<string, BotChatTreeWorker>,
  node: Pick<OrchestrationGraphNode, 'dispatchId' | 'latestDispatchId'>
): BotChatTreeWorker | undefined {
  return (
    (node.latestDispatchId ? index.get(node.latestDispatchId) : undefined) ??
    (node.dispatchId ? index.get(node.dispatchId) : undefined)
  )
}

export function chatTreeWorkerAttempts(
  chain: readonly BotChatTreeWorker[]
): OrchestrationDrawerAttempt[] {
  return chain.map((worker, position) => ({
    relation:
      worker.retryOf != null
        ? 'retry'
        : worker.followUpOf != null
          ? 'follow-up'
          : position === 0
            ? 'start'
            : 'follow-up',
    state: mapChatWorkerState(worker.state),
    startedAt: worker.startedAt,
    settledAt: worker.settledUndated ? null : (worker.settledAt ?? null),
    lastActivityAt: worker.lastActivityAt,
    summary: worker.summary ?? null
  }))
}

function collectAttentionDeltas(
  nodes: readonly OrchestrationGraphNode[],
  needsYouChatIds: ReadonlySet<string>
): Map<string, number> {
  const nodeById = new Map(nodes.map((node) => [node.id, node]))
  const attentionDeltaById = new Map<string, number>()
  for (const chatId of needsYouChatIds) {
    let cursor = nodeById.get(chatId)
    const visited = new Set<string>()
    while (cursor && !visited.has(cursor.id)) {
      visited.add(cursor.id)
      attentionDeltaById.set(cursor.id, (attentionDeltaById.get(cursor.id) ?? 0) + 1)
      cursor = cursor.parentId !== null ? nodeById.get(cursor.parentId) : undefined
    }
  }
  return attentionDeltaById
}

export function applyBotChatTreeLiveState(
  graph: OrchestrationGraph,
  botId: string,
  chats: readonly BotChatTreeChat[]
): OrchestrationGraph {
  const needsYouChatIds = new Set<string>()
  for (const chat of chats) {
    if (chat.live === 'needs-you') {
      needsYouChatIds.add(chat.chatId.length > 0 ? chatNodeId(chat.chatId) : emptyChatNodeId(botId))
    }
  }
  if (needsYouChatIds.size === 0) {
    return graph
  }
  const attentionDeltaById = collectAttentionDeltas(graph.nodes, needsYouChatIds)
  if (attentionDeltaById.size === 0) {
    return graph
  }
  return {
    edges: graph.edges,
    nodes: graph.nodes.map((node) => {
      const delta = attentionDeltaById.get(node.id)
      if (!delta) {
        return node
      }
      const isNeedsYouChat = node.kind === 'chat' && needsYouChatIds.has(node.id)
      return {
        ...node,
        status: isNeedsYouChat ? 'asking' : node.status,
        aggregates: {
          ...node.aggregates,
          attention: node.aggregates.attention + delta
        }
      }
    })
  }
}

export function buildBotChatTreeOrchestrationGraph(
  bot: Pick<Bot, 'id' | 'name' | 'agent'>,
  chats: readonly BotChatTreeChat[]
): OrchestrationGraph {
  const graph = buildOrchestrationGraph(botChatTreeToOrchestrationInput(bot, chats))
  return applyBotChatTreeLiveState(graph, bot.id, chats)
}
