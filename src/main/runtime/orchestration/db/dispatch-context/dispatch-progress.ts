import { OrchestrationError } from '../../orchestration-error'
import type { DispatchContextRow } from '../orchestration-records'
import type { OrchestrationDb } from '../orchestration-db'
import type { OrchestrationWorkerPhase } from '../../../../../shared/orchestration/workers/worker-phase'
import type { OrchestrationWorkerReviewVerdict } from '../../../../../shared/orchestration/workers/worker-review-verdict'

type WorkerProgressUpdate = {
  dispatchId: string
  note?: string
  phase?: OrchestrationWorkerPhase
  verdict?: OrchestrationWorkerReviewVerdict
  at?: string
}

export function updateDispatchProgressInTransaction(
  db: OrchestrationDb,
  params: WorkerProgressUpdate
): boolean {
  const at = params.at ?? new Date().toISOString()
  const sets: string[] = []
  const values: string[] = []
  if (params.note !== undefined) {
    sets.push('progress_note = ?', 'progress_updated_at = ?')
    values.push(params.note, at)
  }
  if (params.phase !== undefined) {
    sets.push('phase = ?')
    values.push(params.phase)
  }
  if (params.verdict !== undefined) {
    sets.push('review_verdict = ?')
    values.push(params.verdict)
  }
  if (sets.length === 0) {
    return false
  }
  const runUpdate = () =>
    db.db
      .prepare(
        `UPDATE dispatch_contexts
  SET ${sets.join(', ')}
  WHERE id = ? AND status = 'dispatched'`
      )
      .run(...values, params.dispatchId)
  const updated =
    params.phase === undefined && params.verdict === undefined
      ? db.withProgressOnlyWorkerStatusNotice(runUpdate)
      : runUpdate()
  return updated.changes === 1
}

/** Update progress_note/progress_updated_at on an active dispatch inside an existing transaction. */
export function updateDispatchProgressNoteInTransaction(
  db: OrchestrationDb,
  params: { dispatchId: string; note: string; at?: string }
): boolean {
  const at = params.at ?? new Date().toISOString()
  const updated = db.withProgressOnlyWorkerStatusNotice(() =>
    db.db
      .prepare(
        `UPDATE dispatch_contexts
  SET progress_note = ?, progress_updated_at = ?
  WHERE id = ? AND status = 'dispatched'`
      )
      .run(params.note, at, params.dispatchId)
  )
  return updated.changes === 1
}

export function recordWorkerProgress(
  this: OrchestrationDb,
  params: WorkerProgressUpdate
): DispatchContextRow {
  if (!updateDispatchProgressInTransaction(this, params)) {
    throw new OrchestrationError(
      'dispatch_inactive',
      `Dispatch ${params.dispatchId} is not active.`
    )
  }
  this.workerDockSources?.changedDispatchProgress(params.dispatchId)
  const reloaded = this.getDispatchContextById(params.dispatchId)
  if (!reloaded) {
    throw new OrchestrationError(
      'dispatch_not_found',
      `Dispatch ${params.dispatchId} was not found.`
    )
  }
  return reloaded
}

export type DispatchProgressMethods = {
  recordWorkerProgress: typeof recordWorkerProgress
}

export function attachDispatchProgress(ctor: { prototype: object }): void {
  Object.assign(ctor.prototype, { recordWorkerProgress })
}
