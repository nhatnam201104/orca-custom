import { getOptionalStringFlagAllowingEmpty } from '../../arguments/flags'
import { RuntimeClientError } from '../../runtime/connection/types'
import {
  invalidOrchestrationWorkerPhaseMessage,
  isOrchestrationWorkerPhase,
  type OrchestrationWorkerPhase
} from '../../../shared/orchestration/workers/worker-phase'

export function readWorkerPhaseFlag(
  flags: Map<string, string | boolean>
): OrchestrationWorkerPhase | undefined {
  const phase = getOptionalStringFlagAllowingEmpty(flags, 'phase')
  if (phase !== undefined && !isOrchestrationWorkerPhase(phase)) {
    throw new RuntimeClientError('invalid_argument', invalidOrchestrationWorkerPhaseMessage(phase))
  }
  return phase
}
