import type { z } from 'zod'
import { OrchestrationError } from '../../orchestration-error'
import type { WorkerStartParams } from '../../../../../shared/rpc-contract/orchestration/orchestration-worker-start-params'

export function refuseWorkerPhaseAndReviews(startParams: z.infer<typeof WorkerStartParams>): void {
  if (startParams.phase === undefined && startParams.reviews === undefined) {
    return
  }
  throw new OrchestrationError(
    'invalid_argument',
    'This Orca keeps no phase or review link for a worker a paired server runs as its own, so --phase and --reviews cannot be used with --on there. Start the worker without them. No effects were applied.',
    { effectsApplied: false }
  )
}
