import type { OrchestrationDb } from '../orchestration-db'

/** Fork orchestration canvas worker phase, review target, and verdict columns (plus v53 brief columns for pre-sync fork DBs). */
export function migrateV59(this: OrchestrationDb, current: number): void {
  if (current >= 59) {
    return
  }
  for (const column of [
    'brief_fetched_at',
    'brief_context',
    'phase',
    'review_of_dispatch_id',
    'review_verdict'
  ] as const) {
    if (!this.hasColumn('dispatch_contexts', column)) {
      this.db.exec(`ALTER TABLE dispatch_contexts ADD COLUMN ${column} TEXT`)
    }
  }
}
