// Pause-gated push / sync-down flows that record their outcome in state.json (mirrors the Python CLI).
import type {
  ApplyResult,
  PreferMode,
  PushPlan,
  SyncDownPlan
} from '../../shared/cloud-sync/cloud-sync-types'
import { executePush, pushCounts } from './cloud-sync-engine'
import { errorMessage } from './cloud-sync-fsutil'
import type { Remote } from './cloud-sync-remote'
import { applySyncDown, planSyncDown } from './cloud-sync-restore'
import { scanLocalFiles, type ScanRoots, type ScanWarn } from './cloud-sync-scanner'
import { ensureNotPaused, markAdopted, recordSyncOutcome } from './cloud-sync-state'

export type SyncContext = {
  readonly roots: ScanRoots
  readonly remote: Remote
  readonly key: Uint8Array
  readonly device: string
  readonly warn?: ScanWarn
}

async function recorded<T>(configDir: string, action: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (error) {
    await recordSyncOutcome(configDir, { action, error: errorMessage(error) }).catch(
      () => undefined
    )
    throw error
  }
}

export async function runPush(context: SyncContext, prune = false): Promise<PushPlan> {
  const { roots } = context
  await ensureNotPaused(roots.configDir)
  return recorded(roots.configDir, 'push', async () => {
    const items = await scanLocalFiles(roots, context.warn)
    const plan = await executePush(items, context.remote, context.key, context.device, prune)
    await markAdopted(roots.configDir, roots.homeDir)
    await recordSyncOutcome(roots.configDir, {
      action: 'push',
      counts: pushCounts(plan, items.length)
    })
    return plan
  })
}

export function syncDownCounts(plan: SyncDownPlan): Record<string, number> {
  return {
    local_only: plan.comparison.localOnly.length,
    remote_only: plan.comparison.remoteOnly.length,
    identical: plan.comparison.identical.length,
    differing: plan.comparison.differing.length
  }
}

export async function previewSyncDown(context: SyncContext): Promise<SyncDownPlan> {
  await ensureNotPaused(context.roots.configDir)
  return planSyncDown(context.remote, context.key, context.roots)
}

/** Plan, snapshot and apply a sync-down, then log it remotely and locally. */
export async function runSyncDown(
  context: SyncContext,
  prefer: PreferMode = 'local',
  operation = 'pull'
): Promise<{ plan: SyncDownPlan; result: ApplyResult }> {
  const { roots } = context
  await ensureNotPaused(roots.configDir)
  return recorded(roots.configDir, operation, async () => {
    const plan = await planSyncDown(context.remote, context.key, roots)
    const result = await applySyncDown(plan, prefer, roots.configDir, operation)
    const counts = { ...syncDownCounts(plan), written: result.filesWritten }
    await context.remote.insertLog(context.device, operation, counts)
    await recordSyncOutcome(roots.configDir, { action: operation, counts })
    return { plan, result }
  })
}
