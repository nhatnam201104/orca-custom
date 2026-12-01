export const ORCHESTRATION_WORKER_REVIEW_VERDICTS = ['pass', 'fail'] as const

export type OrchestrationWorkerReviewVerdict = (typeof ORCHESTRATION_WORKER_REVIEW_VERDICTS)[number]

const VERDICT_SET: ReadonlySet<string> = new Set(ORCHESTRATION_WORKER_REVIEW_VERDICTS)

export function isOrchestrationWorkerReviewVerdict(
  value: string
): value is OrchestrationWorkerReviewVerdict {
  return VERDICT_SET.has(value)
}

export function invalidOrchestrationWorkerReviewVerdictMessage(value: string): string {
  return `invalid verdict '${value}', expected one of: ${ORCHESTRATION_WORKER_REVIEW_VERDICTS.join(', ')}`
}
