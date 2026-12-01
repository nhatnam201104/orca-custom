import type { Bot } from '../../../../../shared/bot-types'
import type { BotChatTreeChat, BotChatTreeWorker } from '../../../../../shared/bots/bot-chat-tree'
import {
  buildOrchestrationGraph,
  chatNodeId,
  type OrchestrationGraph,
  type OrchestrationGraphInput,
  type OrchestrationGraphRow,
  type OrchestrationGraphRowState,
  type OrchestrationPhase,
  type OrchestrationReviewVerdict
} from '../../../../../shared/bots/orchestration-graph-model'
import { emptyChatNodeId } from '../../../../../shared/bots/orchestration-graph-types'

type OptionalS1WorkerFields = BotChatTreeWorker & {
  creatorDispatchId?: string | null
  creatorSessionId?: string | null
  assigneeSessionId?: string | null
  depth?: number
  role?: string | null
  model?: string | null
  phase?: OrchestrationPhase | null
  reviewOfDispatchId?: string | null
  reviewVerdict?: OrchestrationReviewVerdict | null
  followUpOf?: string | null
  retryOf?: string | null
  progressNote?: string | null
  lastActivityAt?: number
  pendingQuestion?: string | boolean | null
  itemRef?: string | null
  prUrl?: string | null
}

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

export function botChatTreeToOrchestrationInput(
  bot: Pick<Bot, 'id' | 'name' | 'agent'>,
  chats: readonly BotChatTreeChat[]
): OrchestrationGraphInput {
  const rows: OrchestrationGraphRow[] = []
  for (const chat of chats) {
    for (const worker of [...chat.running, ...chat.finished]) {
      const s1: OptionalS1WorkerFields = worker
      const dispatchId = worker.dispatchId ?? worker.key
      rows.push({
        dispatchId,
        creatorDispatchId: s1.creatorDispatchId ?? null,
        creatorSessionId: s1.creatorSessionId ?? chat.chatId,
        assigneeSessionId: s1.assigneeSessionId ?? null,
        depth: s1.depth ?? 1,
        role: s1.role ?? null,
        agent: worker.agent ?? null,
        model: s1.model ?? null,
        state: mapChatWorkerState(worker.state),
        title: worker.title,
        progressNote: s1.progressNote ?? worker.summary ?? null,
        createdAt: worker.startedAt,
        lastActivityAt: s1.lastActivityAt ?? worker.settledAt ?? worker.startedAt,
        phase: s1.phase ?? null,
        reviewOfDispatchId: s1.reviewOfDispatchId ?? null,
        reviewVerdict: s1.reviewVerdict ?? null,
        itemRef: s1.itemRef ?? null,
        prUrl: s1.prUrl ?? null,
        pendingQuestion: worker.state === 'needs-you' ? (s1.pendingQuestion ?? true) : null,
        followUpOf: s1.followUpOf ?? null,
        retryOf: s1.retryOf ?? null
      })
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

  const nodeById = new Map(graph.nodes.map((node) => [node.id, node]))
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
