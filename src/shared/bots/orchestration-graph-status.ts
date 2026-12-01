import {
  ORCHESTRATION_PHASES,
  type OrchestrationGraphNodeStatus,
  type OrchestrationGraphRow,
  type OrchestrationGraphRowState,
  type OrchestrationPhase,
  type OrchestrationReviewVerdict
} from './orchestration-graph-types'

function hasPendingQuestion(value: string | boolean | null): boolean {
  if (typeof value === 'string') {
    return value.length > 0
  }
  return value === true
}

function isLiveState(state: OrchestrationGraphRowState): boolean {
  return state === 'working' || state === 'asking' || state === 'pending' || state === 'dispatched'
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
    (isLiveState(row.state) && hasPendingQuestion(row.pendingQuestion))
  ) {
    return 'asking'
  }
  if (isLiveState(row.state)) {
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

export function isAttentionStatus(
  status: OrchestrationGraphNodeStatus,
  reviewVerdict: OrchestrationReviewVerdict | null
): boolean {
  return status === 'asking' || status === 'failed' || reviewVerdict === 'fail'
}
