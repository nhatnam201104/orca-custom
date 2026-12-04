// Errors leave main only as short, scrubbed messages: no password, token or recovery key may ride
// along in an error string the renderer shows, logs or reports.
import { ZodError } from 'zod'

const MAX_MESSAGE_CHARS = 500
const REDACTED = '[redacted]'

const SECRET_PATTERNS: readonly RegExp[] = [
  // JWTs (Supabase access tokens).
  /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g,
  /\bBearer\s+\S+/gi,
  // A base64 32-byte recovery key.
  /(?<![A-Za-z0-9+/])[A-Za-z0-9+/]{43}=(?![A-Za-z0-9+/=])/g,
  // Long mixed-case alphanumeric runs, the shape of refresh tokens and API keys.
  /\b(?=[A-Za-z0-9_-]*\d)(?=[A-Za-z0-9_-]*[a-z])(?=[A-Za-z0-9_-]*[A-Z])[A-Za-z0-9_-]{24,}\b/g
]

/** Removes every known secret and anything shaped like a token or key from text. */
export function redactCloudSyncSecrets(text: string, secrets: readonly string[] = []): string {
  let scrubbed = text
  for (const secret of secrets) {
    if (secret.length >= 4) {
      scrubbed = scrubbed.split(secret).join(REDACTED)
    }
  }
  for (const pattern of SECRET_PATTERNS) {
    scrubbed = scrubbed.replace(pattern, REDACTED)
  }
  return scrubbed
}

function rawMessage(error: unknown): string {
  if (error instanceof ZodError) {
    const issue = error.issues[0]
    const field = issue?.path.map(String).join('.') || 'request'
    // Issue text never echoes the rejected value, which may be a password.
    return `Invalid Cloud Sync request (${field}: ${issue?.message ?? 'invalid'})`
  }
  if (error instanceof Error && error.message) {
    return error.message
  }
  return 'Cloud Sync failed'
}

/** A fresh Error carrying only the scrubbed message: never the original stack, cause or fields. */
export function sanitizeCloudSyncError(error: unknown, secrets: readonly string[] = []): Error {
  const message = redactCloudSyncSecrets(rawMessage(error), secrets).slice(0, MAX_MESSAGE_CHARS)
  return new Error(message)
}
