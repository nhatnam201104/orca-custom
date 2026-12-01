import { z } from 'zod'
import { lazyZodSchema } from '../../../../../../shared/schema/lazy-zod-schema'
import { OptionalString } from '../../../../../../shared/rpc-contract/rpc-param-primitives'
import { ORCHESTRATION_PROGRESS_NOTE_MAX } from '../../../../../../shared/rpc-contract/orchestration/orchestration-params'
import { ORCHESTRATION_WORKER_PHASES } from '../../../../../../shared/orchestration/workers/worker-phase'
import { ORCHESTRATION_WORKER_REVIEW_VERDICTS } from '../../../../../../shared/orchestration/workers/worker-review-verdict'

const TASK_STATUSES = ['pending', 'ready', 'dispatched', 'completed', 'failed', 'blocked'] as const

export const TaskUpdateParams = lazyZodSchema(() =>
  z
    .object({
      id: OptionalString,
      status: z
        .enum(TASK_STATUSES, {
          error: `Invalid --status; expected one of: ${TASK_STATUSES.join(', ')}`
        })
        .optional(),
      result: OptionalString,
      note: z
        .string()
        .trim()
        .min(1, '--note cannot be empty.')
        .max(
          ORCHESTRATION_PROGRESS_NOTE_MAX,
          `Progress note must be at most ${ORCHESTRATION_PROGRESS_NOTE_MAX} characters.`
        )
        .optional(),
      phase: z
        .enum(ORCHESTRATION_WORKER_PHASES, {
          error: `Invalid --phase; expected one of: ${ORCHESTRATION_WORKER_PHASES.join(', ')}`
        })
        .optional(),
      verdict: z
        .enum(ORCHESTRATION_WORKER_REVIEW_VERDICTS, {
          error: `Invalid --verdict; expected one of: ${ORCHESTRATION_WORKER_REVIEW_VERDICTS.join(', ')}`
        })
        .optional(),
      run: OptionalString,
      callerTerminalHandle: OptionalString,
      senderPaneKey: OptionalString
    })
    .superRefine((params, ctx) => {
      const hasStatus = params.status !== undefined
      const hasNote = params.note !== undefined
      const hasPhase = params.phase !== undefined
      const hasVerdict = params.verdict !== undefined
      if (hasStatus === (hasNote || hasPhase || hasVerdict)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: hasStatus
            ? hasNote
              ? '--note is for passive worker updates and cannot be combined with --status.'
              : hasPhase
                ? '--phase is for passive worker updates and cannot be combined with --status.'
                : '--verdict is for passive worker updates and cannot be combined with --status.'
            : 'Choose --status, --note, --phase or --verdict.'
        })
        return
      }
      if (hasStatus && !params.id) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Missing --id' })
      }
      if ((hasNote || hasPhase || hasVerdict) && params.result !== undefined) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: '--result requires --status.' })
      }
    })
)
