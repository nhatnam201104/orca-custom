import { getOptionalStringFlagAllowingEmpty } from '../../arguments/flags'
import { RuntimeClientError } from '../../runtime/connection/types'
import {
  invalidOrchestrationWorkerReviewVerdictMessage,
  isOrchestrationWorkerReviewVerdict,
  type OrchestrationWorkerReviewVerdict
} from '../../../shared/orchestration/workers/worker-review-verdict'

export function readWorkerVerdictFlag(
  flags: Map<string, string | boolean>
): OrchestrationWorkerReviewVerdict | undefined {
  const verdict = getOptionalStringFlagAllowingEmpty(flags, 'verdict')
  if (verdict !== undefined && !isOrchestrationWorkerReviewVerdict(verdict)) {
    throw new RuntimeClientError(
      'invalid_argument',
      invalidOrchestrationWorkerReviewVerdictMessage(verdict)
    )
  }
  return verdict
}
