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

function encodeLoneSurrogate(codeUnit: number): string {
  const b2 = (0x80 | ((codeUnit >> 6) & 0x3f)).toString(16).toUpperCase()
  const b3 = (0x80 | (codeUnit & 0x3f)).toString(16).toUpperCase()
  return `%ED%${b2}%${b3}`
}

function encodeWithLoneSurrogates(value: string): string {
  let out = ''
  let segmentStart = 0
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i)
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = i + 1 < value.length ? value.charCodeAt(i + 1) : 0
      if (next >= 0xdc00 && next <= 0xdfff) {
        i += 1
        continue
      }
    } else if (code < 0xdc00 || code > 0xdfff) {
      continue
    }
    if (i > segmentStart) {
      out += encodeURIComponent(value.slice(segmentStart, i))
    }
    out += encodeLoneSurrogate(code)
    segmentStart = i + 1
  }
  if (segmentStart < value.length) {
    out += encodeURIComponent(value.slice(segmentStart))
  }
  return out
}

const URI_UNESCAPED_PATTERN = /^[A-Za-z0-9\-_.!~*'()]*$/

export function encodeGraphIdPart(value: string): string {
  if (URI_UNESCAPED_PATTERN.test(value)) {
    return value
  }
  try {
    return encodeURIComponent(value)
  } catch {
    return encodeWithLoneSurrogates(value)
  }
}

export function botNodeId(botId: string): string {
  return `bot:${encodeGraphIdPart(botId)}`
}

export function chatNodeId(chatId: string): string {
  return `chat:${encodeGraphIdPart(chatId)}`
}

export function emptyChatNodeId(botId: string): string {
  return `chat:#empty:${encodeGraphIdPart(botId)}`
}

export function dispatchNodeId(dispatchId: string): string {
  return `dispatch:${encodeGraphIdPart(dispatchId)}`
}
