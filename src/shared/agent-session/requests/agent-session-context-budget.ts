import { sliceTailAtCodeUnitLimit } from '../../text/surrogate-safe-text-slice'
import type { AgentJournalMessageItem } from '../journal/agent-session-journal-types'

export const MAX_CONTEXT_CHARS = 36_000
export const PROMPT_TOTAL_BUDGET_CHARS = 32_000
export const PROMPT_RIDE_ALONG_BUDGET_CHARS = 16_000

export function trimAgentSessionContext(value: string, source = 'terminal output'): string {
  if (value.length <= MAX_CONTEXT_CHARS) {
    return value
  }
  const omitted = value.length - MAX_CONTEXT_CHARS
  const marker = `\n\n[Earlier ${source} omitted: ${omitted} characters]\n\n`
  return `${marker}${sliceTailAtCodeUnitLimit(value, MAX_CONTEXT_CHARS - marker.length)}`
}

function clipBudgetText(text: string, maxChars: number, markerLabel: string): string {
  if (text.length <= maxChars) {
    return text
  }
  if (maxChars <= 0) {
    return ''
  }
  const omitted = text.length - maxChars
  const marker = `\n… [${markerLabel}: ${omitted} chars omitted] …\n`
  if (maxChars <= marker.length + 16) {
    return text.slice(0, maxChars)
  }
  const keep = maxChars - marker.length
  const head = Math.ceil(keep * 0.6)
  const tail = keep - head
  return `${text.slice(0, head)}${marker}${tail > 0 ? text.slice(-tail) : ''}`
}

function shrinkPartsToBudget(
  parts: readonly string[],
  budget: number,
  markerLabel: string
): { parts: string[]; truncated: boolean } {
  const total = parts.reduce((sum, part) => sum + part.length, 0)
  if (total <= budget) {
    return { parts: [...parts], truncated: false }
  }
  if (budget <= 0 || parts.length === 0) {
    return { parts: parts.map(() => ''), truncated: total > 0 }
  }
  const out = [...parts]
  let excess = total - budget
  const ranked = out
    .map((part, idx) => ({ len: part.length, idx }))
    .filter((entry) => entry.len > 0)
    .sort((left, right) => right.len - left.len)
  const remainingTotal = ranked.reduce((sum, entry) => sum + entry.len, 0)
  for (let i = 0; i < ranked.length && excess > 0; i++) {
    const { idx, len } = ranked[i]!
    const cut =
      i === ranked.length - 1 ? excess : Math.min(len, Math.ceil((excess * len) / remainingTotal))
    const target = Math.max(0, len - cut)
    const clipped = clipBudgetText(out[idx]!, target, markerLabel)
    excess -= len - clipped.length
    out[idx] = clipped
  }
  return { parts: out, truncated: true }
}

/** Outgoing prompt budget gate: caps ride-along blocks under `rideAlongBudget` (16k) first,
 *  then caps total prompt text under `totalBudget` (32k) preserving all 1:1 `parts` slots. */
export function applyPromptBudgetGate(
  body: AgentJournalMessageItem,
  rideAlongParts: readonly string[],
  options: { totalBudget?: number; rideAlongBudget?: number } = {}
): { body: AgentJournalMessageItem; parts: string[]; truncated: boolean } {
  const totalBudget = options.totalBudget ?? PROMPT_TOTAL_BUDGET_CHARS
  const rideAlongBudget = options.rideAlongBudget ?? PROMPT_RIDE_ALONG_BUDGET_CHARS
  const rideCapped = shrinkPartsToBudget(rideAlongParts, rideAlongBudget, 'ride-along truncated')
  const partsAfterRide = rideCapped.parts
  const partsChars = partsAfterRide.reduce((sum, part) => sum + part.length, 0)
  const textIndices = body.blocks
    .map((block, index) => (block.type === 'text' ? index : -1))
    .filter((index) => index >= 0)
  const bodyTextChars = textIndices.reduce(
    (sum, index) =>
      sum + (body.blocks[index]?.type === 'text' ? body.blocks[index].text.length : 0),
    0
  )
  if (partsChars + bodyTextChars <= totalBudget) {
    return { body, parts: partsAfterRide, truncated: rideCapped.truncated }
  }
  // Prefer preserving body up to `(totalBudget - minPartsKeep)` so oversized ride-along shrinks first.
  const minPartsKeep = Math.min(partsChars, 2_000)
  const allowedPartsForTotal = Math.max(minPartsKeep, totalBudget - bodyTextChars)
  const totalPartsCapped = shrinkPartsToBudget(
    partsAfterRide,
    Math.min(rideAlongBudget, allowedPartsForTotal),
    'prompt budget truncated'
  )
  const finalPartsChars = totalPartsCapped.parts.reduce((sum, part) => sum + part.length, 0)
  const allowedBodyChars = Math.max(0, totalBudget - finalPartsChars)
  if (bodyTextChars <= allowedBodyChars) {
    return {
      body,
      parts: totalPartsCapped.parts,
      truncated: rideCapped.truncated || totalPartsCapped.truncated
    }
  }
  const textBlocks = textIndices.map((index) => {
    const block = body.blocks[index]
    return block?.type === 'text' ? block.text : ''
  })
  const trimmedBody = shrinkPartsToBudget(textBlocks, allowedBodyChars, 'prompt body truncated')
  let nextTextSlot = 0
  const nextBlocks = body.blocks.map((block) =>
    block.type === 'text'
      ? { ...block, text: trimmedBody.parts[nextTextSlot++] ?? block.text }
      : block
  )
  return {
    body: { ...body, blocks: nextBlocks },
    parts: totalPartsCapped.parts,
    truncated: true
  }
}
