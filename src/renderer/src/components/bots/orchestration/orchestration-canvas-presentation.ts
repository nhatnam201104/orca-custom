import type { Translate } from '@/i18n/use-translate'
import {
  UNKNOWN_PARENT_NODE_ID,
  type OrchestrationGraphNode,
  type OrchestrationGraphNodeKind,
  type OrchestrationGraphNodeStatus,
  type OrchestrationPhase
} from '../../../../../shared/bots/orchestration-graph-model'

export {
  applyBotChatTreeLiveState,
  botChatTreeToOrchestrationInput,
  buildBotChatTreeOrchestrationGraph
} from './orchestration-bot-tree-adapter'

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
      return t('bots.orchestration.phase.idea', 'Idea')
    case 'spec':
      return t('bots.orchestration.phase.spec', 'Spec')
    case 'approve':
      return t('bots.orchestration.phase.approve', 'Approve')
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

export function formatOrchestrationKindLabel(
  kind: OrchestrationGraphNodeKind,
  t: Translate
): string {
  switch (kind) {
    case 'owner':
      return t('bots.orchestration.kind.owner', 'owner')
    case 'bot':
      return t('bots.orchestration.kind.bot', 'bot')
    case 'chat':
      return t('bots.orchestration.kind.chat', 'chat')
    case 'worker':
      return t('bots.orchestration.kind.worker', 'worker')
    case 'reviewer':
      return t('bots.orchestration.kind.reviewer', 'reviewer')
    case 'group':
      return t('bots.orchestration.kind.group', 'group')
  }
}

export function formatOrchestrationStatusLabel(
  status: OrchestrationGraphNodeStatus,
  t: Translate
): string {
  switch (status) {
    case 'working':
      return t('bots.orchestration.status.working', 'working')
    case 'completed':
      return t('bots.orchestration.status.completed', 'done')
    case 'failed':
      return t('bots.orchestration.status.failed', 'failed')
    case 'stopped':
      return t('bots.orchestration.status.stopped', 'stopped')
    case 'asking':
      return t('bots.orchestration.status.asking', 'waiting on you')
    case 'pass':
      return t('bots.orchestration.status.pass', 'PASS')
    case 'fail':
      return t('bots.orchestration.status.fail', 'FAIL')
    case 'unverifiable':
      return t('bots.orchestration.status.unverifiable', 'unknown')
    case 'idle':
      return t('bots.orchestration.status.idle', 'idle')
  }
}

export function formatOrchestrationNodeDisplayTitle(
  node: Pick<OrchestrationGraphNode, 'id' | 'kind' | 'label'>,
  t: Translate
): string {
  if (node.kind === 'owner') {
    return t('bots.orchestration.ownerName', 'You')
  }
  if (node.id === UNKNOWN_PARENT_NODE_ID) {
    return t('bots.orchestration.unknownParentTitle', 'Unknown parent')
  }
  return node.label
}

export function formatOrchestrationNodeAriaLabel(
  node: Pick<OrchestrationGraphNode, 'id' | 'kind' | 'label' | 'status' | 'aggregates'>,
  t: Translate
): string {
  const title = formatOrchestrationNodeDisplayTitle(node, t)
  const kind = formatOrchestrationKindLabel(node.kind, t)
  const status =
    node.kind === 'chat' && node.aggregates.gate
      ? t('bots.orchestration.phaseGateNote', 'waiting for your approval')
      : formatOrchestrationStatusLabel(node.status, t)
  return `${title}, ${kind}, ${status}`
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
    return t('bots.orchestration.time.seconds', '{{count}}s', { count: diffSec })
  }
  if (diffSec < 3600) {
    return t('bots.orchestration.time.minutes', '{{count}}m', {
      count: Math.floor(diffSec / 60)
    })
  }
  if (diffSec < 86400) {
    return t('bots.orchestration.time.hours', '{{count}}h', {
      count: Math.floor(diffSec / 3600)
    })
  }
  return t('bots.orchestration.time.days', '{{count}}d', {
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
