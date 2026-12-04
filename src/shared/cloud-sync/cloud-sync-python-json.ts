// Byte-compatible ports of Python's `json.dumps(..., sort_keys=True)` and `repr(str)`.

export type PythonJsonOptions = { readonly indent?: number }

/** A JSON object (Python dict), as opposed to an array or primitive. */
export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Order strings by code point, as Python's `sorted()` does (JS `<` compares UTF-16 units). */
export function compareCodePoints(a: string, b: string): number {
  const left = Array.from(a)
  const right = Array.from(b)
  const length = Math.min(left.length, right.length)
  for (let index = 0; index < length; index++) {
    const diff = left[index].codePointAt(0)! - right[index].codePointAt(0)!
    if (diff !== 0) {
      return diff
    }
  }
  return left.length - right.length
}

const SHORT_ESCAPES: Readonly<Record<string, string>> = {
  '"': '\\"',
  '\\': '\\\\',
  '\n': '\\n',
  '\r': '\\r',
  '\t': '\\t',
  '\b': '\\b',
  '\f': '\\f'
}

/** `ensure_ascii=True` string encoding: everything outside printable ASCII becomes \uXXXX. */
function pythonJsonString(value: string): string {
  let out = '"'
  for (let index = 0; index < value.length; index++) {
    const char = value[index]
    const short = SHORT_ESCAPES[char]
    if (short) {
      out += short
      continue
    }
    const code = value.charCodeAt(index)
    out += code < 0x20 || code > 0x7e ? `\\u${code.toString(16).padStart(4, '0')}` : char
  }
  return `${out}"`
}

function pythonNumber(value: number): string {
  if (!Number.isFinite(value)) {
    return Number.isNaN(value) ? 'NaN' : value > 0 ? 'Infinity' : '-Infinity'
  }
  return String(value)
}

function encode(value: unknown, indent: number | undefined, level: number): string {
  if (value === null || value === undefined) {
    return 'null'
  }
  if (typeof value === 'boolean') {
    return value ? 'true' : 'false'
  }
  if (typeof value === 'number') {
    return pythonNumber(value)
  }
  if (typeof value === 'string') {
    return pythonJsonString(value)
  }
  let members: string[]
  if (Array.isArray(value)) {
    members = value.map((item) => encode(item, indent, level + 1))
  } else if (isPlainObject(value)) {
    members = Object.entries(value)
      .filter((entry) => entry[1] !== undefined)
      .sort((a, b) => compareCodePoints(a[0], b[0]))
      .map(([key, item]) => `${pythonJsonString(key)}: ${encode(item, indent, level + 1)}`)
  } else {
    return 'null'
  }
  const [open, close] = Array.isArray(value) ? ['[', ']'] : ['{', '}']
  if (members.length === 0) {
    return open + close
  }
  if (indent === undefined) {
    return `${open}${members.join(', ')}${close}`
  }
  const inner = `\n${' '.repeat(indent * (level + 1))}`
  return `${open}${inner}${members.join(`,${inner}`)}\n${' '.repeat(indent * level)}${close}`
}

/** Python `json.dumps(value, sort_keys=True[, indent=n])` with default separators. */
export function pythonJsonDumps(value: unknown, options: PythonJsonOptions = {}): string {
  return encode(value, options.indent, 0)
}

const REPR_ESCAPES: Readonly<Record<string, string>> = {
  '\\': '\\\\',
  '\n': '\\n',
  '\r': '\\r',
  '\t': '\\t'
}

/** Python `repr()` of a str for error messages (non-printable approximation: C0/C1 controls). */
export function pythonRepr(value: string): string {
  const quote = value.includes("'") && !value.includes('"') ? '"' : "'"
  let out = quote
  for (const char of value) {
    const code = char.codePointAt(0)!
    if (REPR_ESCAPES[char]) {
      out += REPR_ESCAPES[char]
    } else if (char === quote) {
      out += `\\${quote}`
    } else if (code < 0x20 || code === 0x7f || (code >= 0x80 && code < 0xa0)) {
      out += `\\x${code.toString(16).padStart(2, '0')}`
    } else {
      out += char
    }
  }
  return out + quote
}
