import {
  ORCHESTRATION_PHASES,
  type OrchestrationGraph,
  type OrchestrationGraphNode,
  type OrchestrationGraphRowState,
  type OrchestrationPhase
} from '../../../../../shared/bots/orchestration-graph-model'
import { isRunningNodeStatus } from '../../../../../shared/bots/orchestration-graph-layout'
import { isLiveRowState } from '../../../../../shared/bots/orchestration-graph-status'

export type OrchestrationPhaseStepState = 'done' | 'cur' | 'gate' | 'todo'

export type OrchestrationDrawerPhaseRow = {
  phase: OrchestrationPhase
  state: OrchestrationPhaseStepState
  workers: number
}

export type OrchestrationDrawerAttempt = {
  relation: 'start' | 'retry' | 'follow-up'
  state: OrchestrationGraphRowState
  startedAt: number
  settledAt: number | null
  lastActivityAt: number
  summary: string | null
}

export type OrchestrationDrawerTimelineEntry =
  | {
      at: number
      event: 'started'
      attempt: number
      relation: OrchestrationDrawerAttempt['relation']
    }
  | { at: number; event: 'activity'; attempt: number }
  | {
      at: number
      event: 'settled'
      attempt: number
      outcome: OrchestrationDrawerSettledOutcome
      summary: string | null
    }

export type OrchestrationDrawerActions = {
  answer: boolean
  open: boolean
  message: boolean
  stop: boolean
}

export type OrchestrationNodeDrawerModel = {
  node: OrchestrationGraphNode
  assignedBy: readonly OrchestrationGraphNode[]
  childCount: number
  phaseRows: readonly OrchestrationDrawerPhaseRow[] | null
  timeline: readonly OrchestrationDrawerTimelineEntry[] | null
  actions: OrchestrationDrawerActions
}

export function orchestrationPhaseStepState(
  phaseIndex: number,
  isGate: boolean,
  isLive: boolean,
  index: number
): OrchestrationPhaseStepState {
  if (index < phaseIndex) {
    return 'done'
  }
  if (index > phaseIndex) {
    return 'todo'
  }
  if (isGate) {
    return 'gate'
  }
  return isLive ? 'cur' : 'done'
}

export function isDispatchNode(node: Pick<OrchestrationGraphNode, 'kind'>): boolean {
  return node.kind === 'worker' || node.kind === 'reviewer'
}

function childrenByParent(graph: OrchestrationGraph): Map<string, OrchestrationGraphNode[]> {
  const index = new Map<string, OrchestrationGraphNode[]>()
  for (const node of graph.nodes) {
    if (node.parentId === null) {
      continue
    }
    const siblings = index.get(node.parentId)
    if (siblings) {
      siblings.push(node)
    } else {
      index.set(node.parentId, [node])
    }
  }
  return index
}

export function collectAssignedByChain(
  graph: OrchestrationGraph,
  node: Pick<OrchestrationGraphNode, 'id' | 'parentId'>
): OrchestrationGraphNode[] {
  const byId = new Map(graph.nodes.map((candidate) => [candidate.id, candidate]))
  const chain: OrchestrationGraphNode[] = []
  const seen = new Set<string>([node.id])
  let cursor = node.parentId === null ? undefined : byId.get(node.parentId)
  while (cursor && !seen.has(cursor.id)) {
    seen.add(cursor.id)
    chain.push(cursor)
    cursor = cursor.parentId === null ? undefined : byId.get(cursor.parentId)
  }
  return chain.toReversed()
}

export function buildChatPhaseRows(
  graph: OrchestrationGraph,
  node: OrchestrationGraphNode
): OrchestrationDrawerPhaseRow[] | null {
  const phaseIndex = node.aggregates.phaseIndex
  if (node.kind !== 'chat' || phaseIndex === null) {
    return null
  }
  const children = childrenByParent(graph)
  const workers = new Map<OrchestrationPhase, number>()
  const stack = [...(children.get(node.id) ?? [])]
  while (stack.length > 0) {
    const current = stack.pop()
    if (!current) {
      continue
    }
    if (isDispatchNode(current) && current.phase !== null) {
      workers.set(current.phase, (workers.get(current.phase) ?? 0) + 1)
    }
    stack.push(...(children.get(current.id) ?? []))
  }
  const isGate = node.aggregates.gate
  const isLive = isRunningNodeStatus(node.status) || node.aggregates.running > 0
  return ORCHESTRATION_PHASES.map((phase, index) => ({
    phase,
    state: orchestrationPhaseStepState(phaseIndex, isGate, isLive, index),
    workers: workers.get(phase) ?? 0
  }))
}

export type OrchestrationDrawerSettledOutcome = 'completed' | 'failed' | 'stopped'

function settledOutcome(
  state: OrchestrationGraphRowState
): OrchestrationDrawerSettledOutcome | null {
  switch (state) {
    case 'completed':
      return 'completed'
    case 'failed':
      return 'failed'
    case 'stopped':
      return 'stopped'
    default:
      return null
  }
}

export function buildWorkerTimeline(
  attempts: readonly OrchestrationDrawerAttempt[]
): OrchestrationDrawerTimelineEntry[] | null {
  if (attempts.length === 0) {
    return null
  }
  const entries: OrchestrationDrawerTimelineEntry[] = []
  attempts.forEach((attempt, index) => {
    const number = index + 1
    entries.push({
      at: attempt.startedAt,
      event: 'started',
      attempt: number,
      relation: attempt.relation
    })
    const outcome = attempt.settledAt === null ? null : settledOutcome(attempt.state)
    if (attempt.settledAt !== null && outcome !== null) {
      entries.push({
        at: attempt.settledAt,
        event: 'settled',
        attempt: number,
        outcome,
        summary: attempt.summary
      })
    }
    if (attempt.settledAt === null && isLiveRowState(attempt.state)) {
      entries.push({ at: attempt.lastActivityAt, event: 'activity', attempt: number })
    }
  })
  return entries.toSorted((a, b) => a.at - b.at)
}

export function buildNodeDrawerModel({
  graph,
  node,
  attempts = [],
  canOpen = false,
  canMessage = false,
  canStop = false
}: {
  graph: OrchestrationGraph
  node: OrchestrationGraphNode
  attempts?: readonly OrchestrationDrawerAttempt[]
  canOpen?: boolean
  canMessage?: boolean
  canStop?: boolean
}): OrchestrationNodeDrawerModel {
  const dispatch = isDispatchNode(node)
  const open = dispatch && canOpen
  return {
    node,
    assignedBy: collectAssignedByChain(graph, node),
    childCount: graph.nodes.reduce(
      (count, candidate) => count + Number(candidate.parentId === node.id),
      0
    ),
    phaseRows: buildChatPhaseRows(graph, node),
    timeline: dispatch ? buildWorkerTimeline(attempts) : null,
    actions: {
      answer: open && node.status === 'asking',
      open,
      message: open && canMessage,
      stop: dispatch && canStop
    }
  }
}
