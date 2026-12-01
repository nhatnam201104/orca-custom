export const ORCHESTRATION_WORKER_PHASES = [
  'idea',
  'spec',
  'approve',
  'code',
  'review',
  'rebase',
  'pr'
] as const

export type OrchestrationWorkerPhase = (typeof ORCHESTRATION_WORKER_PHASES)[number]

const PHASE_SET: ReadonlySet<string> = new Set(ORCHESTRATION_WORKER_PHASES)

export function isOrchestrationWorkerPhase(value: string): value is OrchestrationWorkerPhase {
  return PHASE_SET.has(value)
}

export function invalidOrchestrationWorkerPhaseMessage(value: string): string {
  return `invalid phase '${value}', expected one of: ${ORCHESTRATION_WORKER_PHASES.join(', ')}`
}
