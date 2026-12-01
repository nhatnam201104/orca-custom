import {
  ORCHESTRATION_PHASES,
  type OrchestrationGraphNodeStatus,
  type OrchestrationGraphRow,
  type OrchestrationGraphRowState,
  type OrchestrationPhase
} from './orchestration-graph-types'

const ROW_STATE_RANK: Record<OrchestrationGraphRowState, number> = {
  working: 5,
  pending: 5,
  dispatched: 5,
  asking: 4,
  failed: 3,
  completed: 2,
  stopped: 1,
  unverifiable: 0
}

const TIP_LIVENESS_RANK: Record<OrchestrationGraphRowState, number> = {
  working: 2,
  pending: 2,
  dispatched: 2,
  asking: 1,
  failed: 0,
  completed: 0,
  stopped: 0,
  unverifiable: 0
}

function hasPendingQuestion(value: string | boolean | null): boolean {
  if (typeof value === 'string') {
    return value.length > 0
  }
  return value === true
}

export function isLiveRowState(state: OrchestrationGraphRowState): boolean {
  return state === 'working' || state === 'asking' || state === 'pending' || state === 'dispatched'
}

export function rowStateRank(state: OrchestrationGraphRowState): number {
  return ROW_STATE_RANK[state] ?? 0
}

export function tipLivenessRank(state: OrchestrationGraphRowState): number {
  return TIP_LIVENESS_RANK[state] ?? 0
}

export function finiteTimestamp(value: number | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

export function createdAtOf(row: OrchestrationGraphRow): number {
  return typeof row.createdAt === 'number' && Number.isFinite(row.createdAt)
    ? row.createdAt
    : finiteTimestamp(row.lastActivityAt)
}

export function resolveDispatchStatus(
  row: OrchestrationGraphRow,
  isReviewer: boolean
): OrchestrationGraphNodeStatus {
  if (row.state === 'failed') {
    return 'failed'
  }
  if (
    row.state === 'asking' ||
    (isLiveRowState(row.state) && hasPendingQuestion(row.pendingQuestion))
  ) {
    return 'asking'
  }
  if (isLiveRowState(row.state)) {
    return 'working'
  }
  if (row.state === 'stopped') {
    return 'stopped'
  }
  if (row.state === 'unverifiable') {
    return 'unverifiable'
  }
  if (isReviewer && row.reviewVerdict === 'fail') {
    return 'fail'
  }
  if (isReviewer && row.reviewVerdict === 'pass') {
    return 'pass'
  }
  return 'completed'
}

export function phaseIndexOf(phase: OrchestrationPhase | null): number | null {
  if (phase === null) {
    return null
  }
  const index = ORCHESTRATION_PHASES.indexOf(phase)
  return index !== -1 ? index : null
}

export function isRunningStatus(status: OrchestrationGraphNodeStatus): boolean {
  return status === 'working' || status === 'asking'
}
