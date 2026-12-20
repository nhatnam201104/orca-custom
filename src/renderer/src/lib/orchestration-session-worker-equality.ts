import type { OrchestrationSessionWorker } from '../../../shared/orchestration-session-workers'

function sameBackgroundWait(
  a: OrchestrationSessionWorker['backgroundWait'],
  b: OrchestrationSessionWorker['backgroundWait']
): boolean {
  if (a === b) {
    return true
  }
  if (!a || !b) {
    return false
  }
  return (
    a.since === b.since &&
    a.commands.length === b.commands.length &&
    a.commands.every((command, index) => command === b.commands[index])
  )
}

export function sameWorker(a: OrchestrationSessionWorker, b: OrchestrationSessionWorker): boolean {
  return (
    a.dispatchId === b.dispatchId &&
    a.title === b.title &&
    a.agent === b.agent &&
    a.model === b.model &&
    a.state === b.state &&
    a.activity === b.activity &&
    sameBackgroundWait(a.backgroundWait, b.backgroundWait) &&
    a.pendingQuestion === b.pendingQuestion &&
    a.liveness === b.liveness &&
    a.host === b.host &&
    a.worktreeId === b.worktreeId &&
    a.address === b.address &&
    a.paneKey === b.paneKey &&
    a.chatSessionId === b.chatSessionId &&
    a.startedAt === b.startedAt &&
    a.settledAt === b.settledAt &&
    a.summary === b.summary &&
    a.progressNote === b.progressNote &&
    a.progressUpdatedAt === b.progressUpdatedAt &&
    a.createdAt === b.createdAt &&
    a.lastActivityAt === b.lastActivityAt &&
    a.depth === b.depth &&
    a.creatorDispatchId === b.creatorDispatchId &&
    a.creatorSessionId === b.creatorSessionId &&
    a.assigneeSessionId === b.assigneeSessionId &&
    a.phase === b.phase &&
    a.reviewOfDispatchId === b.reviewOfDispatchId &&
    a.reviewVerdict === b.reviewVerdict &&
    a.followUpOf === b.followUpOf &&
    a.retryOf === b.retryOf &&
    a.itemRef === b.itemRef
  )
}

export function workersEqual(
  a: readonly OrchestrationSessionWorker[],
  b: readonly OrchestrationSessionWorker[]
): boolean {
  return a.length === b.length && a.every((worker, index) => sameWorker(worker, b[index]!))
}
