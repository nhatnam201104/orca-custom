import type { Translate } from '@/i18n/use-translate'
import type { Bot } from '../../../../../shared/bot-types'
import type { BotChatTreeChat, BotChatTreeWorker } from '../../../../../shared/bots/bot-chat-tree'
import type {
  OrchestrationGraphInput,
  OrchestrationGraphNode,
  OrchestrationGraphNodeStatus,
  OrchestrationGraphRow,
  OrchestrationGraphRowState,
  OrchestrationPhase,
  OrchestrationReviewVerdict
} from '../../../../../shared/bots/orchestration-graph-model'

export type OrchestrationModelFamily = 'claude' | 'glm' | 'gemini' | 'neutral'

export type OrchestrationBotSubNode = {
  id: string
  name: string
  portLabel: string
  iconKind: 'model' | 'memory' | 'skill'
}

export type OrchestrationWorkerIconKind = 'code' | 'search' | 'doc' | 'pr' | 'db' | 'check'

export type OrchestrationNodeData = {
  node: OrchestrationGraphNode
  childCount: number
  hiddenCount: number
  collapsed: boolean
  dimmed: boolean
  selected: boolean
  subtitle: string | null
  chatNote: string | null
  subs: readonly OrchestrationBotSubNode[]
  now: number
}

export type OrchestrationSubNodeData = {
  sub: OrchestrationBotSubNode
  dimmed: boolean
}

export type OrchestrationEdgeData = {
  edgeKind: 'delegate' | 'live' | 'review' | 'sub'
  dimmed: boolean
}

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

export function resolveModelFamily(
  agent: string | null,
  model: string | null
): OrchestrationModelFamily {
  const combined = `${agent ?? ''} ${model ?? ''}`.toLowerCase()
  if (
    combined.includes('claude') ||
    combined.includes('sonnet') ||
    combined.includes('opus') ||
    combined.includes('haiku')
  ) {
    return 'claude'
  }
  if (combined.includes('zcode') || combined.includes('glm')) {
    return 'glm'
  }
  if (
    combined.includes('antigravity') ||
    combined.includes('gemini') ||
    combined.includes('carbon') ||
    combined.includes('hydrogen')
  ) {
    return 'gemini'
  }
  return 'neutral'
}

export function resolveWorkerIconKind(node: OrchestrationGraphNode): OrchestrationWorkerIconKind {
  if (node.kind === 'reviewer') {
    return 'check'
  }
  const text = `${node.role ?? ''} ${node.label}`.toLowerCase()
  if (node.phase === 'pr' || node.prUrl !== null || /\bpr\b|pull request/.test(text)) {
    return 'pr'
  }
  if (
    text.includes('điều tra') ||
    text.includes('check') ||
    text.includes('chọn') ||
    text.includes('search') ||
    text.includes('investigate') ||
    text.includes('tìm')
  ) {
    return 'search'
  }
  if (text.includes('db') || text.includes('database')) {
    return 'db'
  }
  if (
    node.phase === 'spec' ||
    text.includes('spec') ||
    text.includes('viết') ||
    text.includes('doc') ||
    text.includes('overview')
  ) {
    return 'doc'
  }
  return 'code'
}

export function formatOrchestrationPhaseLabel(phase: OrchestrationPhase, t: Translate): string {
  switch (phase) {
    case 'idea':
      return t('bots.orchestration.phase.idea', 'Ý tưởng')
    case 'spec':
      return t('bots.orchestration.phase.spec', 'Spec')
    case 'approve':
      return t('bots.orchestration.phase.approve', 'Duyệt')
    case 'code':
      return t('bots.orchestration.phase.code', 'Code')
    case 'review':
      return t('bots.orchestration.phase.review', 'Review')
    case 'rebase':
      return t('bots.orchestration.phase.rebase', 'Rebase')
    case 'pr':
      return t('bots.orchestration.phase.pr', 'PR')
  }
}

export function formatOrchestrationStatusLabel(
  status: OrchestrationGraphNodeStatus,
  t: Translate
): string {
  switch (status) {
    case 'working':
      return t('bots.orchestration.status.working', 'đang chạy')
    case 'completed':
      return t('bots.orchestration.status.completed', 'xong')
    case 'failed':
      return t('bots.orchestration.status.failed', 'lỗi')
    case 'stopped':
      return t('bots.orchestration.status.stopped', 'đã dừng')
    case 'asking':
      return t('bots.orchestration.status.asking', 'chờ bạn trả lời')
    case 'pass':
      return t('bots.orchestration.status.pass', 'PASS')
    case 'fail':
      return t('bots.orchestration.status.fail', 'FAIL')
    case 'unverifiable':
      return t('bots.orchestration.status.unverifiable', 'không rõ')
    case 'idle':
      return t('bots.orchestration.status.idle', 'nhàn')
  }
}

export function formatRelativeActivityTime(
  lastActivityAt: number | null,
  now: number,
  t: Translate
): string | null {
  if (lastActivityAt === null || !Number.isFinite(lastActivityAt) || lastActivityAt <= 0) {
    return null
  }
  const diffSec = Math.max(1, Math.floor((now - lastActivityAt) / 1000))
  if (diffSec < 60) {
    return t('bots.orchestration.time.seconds', '{{count}} giây', { count: diffSec })
  }
  if (diffSec < 3600) {
    return t('bots.orchestration.time.minutes', '{{count}} phút', {
      count: Math.floor(diffSec / 60)
    })
  }
  if (diffSec < 86400) {
    return t('bots.orchestration.time.hours', '{{count}} giờ', {
      count: Math.floor(diffSec / 3600)
    })
  }
  return t('bots.orchestration.time.days', '{{count}} ngày', {
    count: Math.floor(diffSec / 86400)
  })
}

export function buildDefaultBotSubNodes(
  botId: string,
  agent: string | null,
  model: string | null,
  t: Translate
): OrchestrationBotSubNode[] {
  const modelName = model ?? agent ?? 'Default'
  return [
    {
      id: `${botId}:model`,
      name: modelName,
      portLabel: t('bots.orchestration.port.model', 'Model'),
      iconKind: 'model'
    },
    {
      id: `${botId}:memory`,
      name: 'MEMORY.md',
      portLabel: t('bots.orchestration.port.memory', 'Memory'),
      iconKind: 'memory'
    },
    {
      id: `${botId}:skill`,
      name: t('bots.orchestration.skill.default', 'skills'),
      portLabel: t('bots.orchestration.port.skill', 'Skill'),
      iconKind: 'skill'
    }
  ]
}

function mapChatWorkerState(state: BotChatTreeWorker['state']): OrchestrationGraphRowState {
  switch (state) {
    case 'running':
      return 'working'
    case 'needs-you':
    case 'asking-bot':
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
        pendingQuestion: s1.pendingQuestion ?? (worker.state === 'needs-you' ? true : null),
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
