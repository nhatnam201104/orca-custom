// Python-compatible UTC timestamps: `datetime.isoformat()` output and `%Y%m%dT%H%M%SZ` stamps.

const pad = (value: number, width = 2): string => String(value).padStart(width, '0')

function roundHalfEven(value: number): number {
  const floor = Math.floor(value)
  const diff = value - floor
  if (diff !== 0.5) {
    return Math.round(value)
  }
  return floor % 2 === 0 ? floor : floor + 1
}

/** Python `datetime.fromtimestamp(sec, UTC).isoformat()` (microseconds only when non-zero). */
export function isoUtc(epochSec: number): string {
  let whole = Math.floor(epochSec)
  let micros = roundHalfEven((epochSec - whole) * 1e6)
  if (micros >= 1_000_000) {
    whole += 1
    micros -= 1_000_000
  }
  const date = new Date(whole * 1000)
  const base =
    `${pad(date.getUTCFullYear(), 4)}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}` +
    `T${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}`
  return `${base}${micros === 0 ? '' : `.${pad(micros, 6)}`}+00:00`
}

export function utcNowIso(nowMs: number = Date.now()): string {
  return isoUtc(nowMs / 1000)
}

/** Snapshot directory stamp, Python `strftime("%Y%m%dT%H%M%SZ")` in UTC. */
export function runStamp(moment: Date): string {
  return (
    `${pad(moment.getUTCFullYear(), 4)}${pad(moment.getUTCMonth() + 1)}${pad(moment.getUTCDate())}` +
    `T${pad(moment.getUTCHours())}${pad(moment.getUTCMinutes())}${pad(moment.getUTCSeconds())}Z`
  )
}

const ISO_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2})(?::?(\d{2})(?::?(\d{2})(?:[.,](\d{1,9}))?)?)?)?(Z|[+-]\d{2}(?::?\d{2}(?::?\d{2})?)?)?$/

/** Seconds since epoch for an ISO-8601 timestamp; naive values are UTC (as Python restore does). */
export function parseIsoTimestamp(value: unknown): number | null {
  if (typeof value !== 'string') {
    return null
  }
  const match = ISO_PATTERN.exec(value)
  if (!match) {
    return null
  }
  const [, y, mo, d, h = '0', mi = '0', s = '0', frac = '', zone = 'Z'] = match
  const fields = [Number(y), Number(mo), Number(d), Number(h), Number(mi), Number(s)]
  if (fields[1] < 1 || fields[1] > 12 || fields[2] < 1 || fields[2] > 31 || fields[3] > 23) {
    return null
  }
  if (fields[4] > 59 || fields[5] > 59) {
    return null
  }
  const ms = Date.UTC(fields[0], fields[1] - 1, fields[2], fields[3], fields[4], fields[5])
  if (new Date(ms).getUTCDate() !== fields[2]) {
    return null
  }
  const fraction = frac ? Number(`0.${frac.slice(0, 6)}`) : 0
  return ms / 1000 + fraction - zoneOffsetSec(zone)
}

function zoneOffsetSec(zone: string): number {
  if (zone === 'Z') {
    return 0
  }
  const sign = zone.startsWith('-') ? -1 : 1
  const digits = zone.slice(1).replaceAll(':', '')
  const hours = Number(digits.slice(0, 2))
  const minutes = Number(digits.slice(2, 4) || '0')
  const seconds = Number(digits.slice(4, 6) || '0')
  return sign * (hours * 3600 + minutes * 60 + seconds)
}
