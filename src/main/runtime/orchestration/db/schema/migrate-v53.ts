import type { OrchestrationDb } from '../orchestration-db'

export function migrateV53(this: OrchestrationDb, current: number): void {
  if (current >= 53) {
    return
  }
  for (const column of ['phase', 'review_of_dispatch_id', 'review_verdict'] as const) {
    if (!this.hasColumn('dispatch_contexts', column)) {
      this.db.exec(`ALTER TABLE dispatch_contexts ADD COLUMN ${column} TEXT`)
    }
  }
}
