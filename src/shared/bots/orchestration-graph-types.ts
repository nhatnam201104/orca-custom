export const ORCHESTRATION_PHASES = [
  'idea',
  'spec',
  'approve',
  'code',
  'review',
  'rebase',
  'pr'
] as const

export type OrchestrationPhase = (typeof ORCHESTRATION_PHASES)[number]

export type OrchestrationReviewVerdict = 'pass' | 'fail'

export type OrchestrationGraphRowState =
  | 'working'
  | 'completed'
  | 'failed'
  | 'stopped'
  | 'asking'
  | 'unverifiable'
  | 'pending'
  | 'dispatched'

export type OrchestrationGraphRow = {
  dispatchId: string
  creatorDispatchId: string | null
  creatorSessionId: string | null
  assigneeSessionId: string | null
  depth: number
  role?: string | null
  agent: string | null
  model: string | null
  state: OrchestrationGraphRowState
  title: string
  progressNote: string | null
  createdAt: number
  lastActivityAt: number
  phase: OrchestrationPhase | null
  reviewOfDispatchId: string | null
  reviewVerdict: OrchestrationReviewVerdict | null
  itemRef: string | null
  prUrl: string | null
  pendingQuestion: string | boolean | null
  followUpOf: string | null
  retryOf: string | null
}

export type OrchestrationGraphBotInput = {
  id: string
  name: string
  agent: string | null
  model: string | null
}

export type OrchestrationGraphChatInput = {
  id: string
  botId: string
  title: string
  liveSessionId: string | null
}

export type OrchestrationGraphInput = {
  bots: readonly OrchestrationGraphBotInput[]
  chats: readonly OrchestrationGraphChatInput[]
  rows: readonly OrchestrationGraphRow[]
}

export type OrchestrationGraphNodeKind = 'owner' | 'bot' | 'chat' | 'worker' | 'reviewer' | 'group'

export type OrchestrationGraphNodeStatus =
  | 'working'
  | 'asking'
  | 'completed'
  | 'failed'
  | 'stopped'
  | 'unverifiable'
  | 'pass'
  | 'fail'
  | 'idle'

export type OrchestrationGraphEdgeKind = 'delegate' | 'review'

export type OrchestrationGraphAggregates = {
  running: number
  attention: number
  phaseIndex: number | null
  gate: boolean
}

export type OrchestrationGraphNode = {
  id: string
  kind: OrchestrationGraphNodeKind
  parentId: string | null
  label: string
  agent: string | null
  model: string | null
  status: OrchestrationGraphNodeStatus
  phase: OrchestrationPhase | null
  aggregates: OrchestrationGraphAggregates
  depth: number
  attempts: number
  dispatchId: string | null
  latestDispatchId: string | null
  role: string | null
  progressNote: string | null
  lastActivityAt: number | null
  itemRef: string | null
  prUrl: string | null
  pendingQuestion: string | boolean | null
  reviewVerdict: OrchestrationReviewVerdict | null
}

export type OrchestrationGraphEdge = {
  from: string
  to: string
  kind: OrchestrationGraphEdgeKind
}

export type OrchestrationGraph = {
  nodes: OrchestrationGraphNode[]
  edges: OrchestrationGraphEdge[]
}

export const OWNER_NODE_ID = 'owner'
export const UNKNOWN_PARENT_NODE_ID = 'group:unknown-parent'

export function botNodeId(botId: string): string {
  return `bot:${encodeURIComponent(botId)}`
}

export function chatNodeId(chatId: string): string {
  return `chat:${encodeURIComponent(chatId)}`
}

export function dispatchNodeId(dispatchId: string): string {
  return `dispatch:${encodeURIComponent(dispatchId)}`
}
