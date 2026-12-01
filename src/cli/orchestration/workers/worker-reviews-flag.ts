import { getOptionalStringFlagAllowingEmpty } from '../../arguments/flags'
import { RuntimeClientError } from '../../runtime/connection/types'

export function readWorkerReviewsFlag(flags: Map<string, string | boolean>): string | undefined {
  const reviews = getOptionalStringFlagAllowingEmpty(flags, 'reviews')
  if (reviews === '') {
    throw new RuntimeClientError(
      'invalid_argument',
      '--reviews requires a value; it was passed empty.'
    )
  }
  return reviews
}
