// Async, symlink-safe ports of Python `orca_sync.fsutil` and `filters.read_regular_file`.
import { randomBytes } from 'node:crypto'
import { constants, type Stats } from 'node:fs'
import { chmod, lstat, mkdir, open, rename, stat, unlink, utimes } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { PRIVATE_DIR_MODE, PRIVATE_FILE_MODE } from '../../shared/cloud-sync/cloud-sync-constants'
import {
  ScanError,
  UnsafeFilesystemError,
  type PathParts
} from '../../shared/cloud-sync/cloud-sync-types'

export type RegularFile = { readonly data: Buffer; readonly mtimeSec: number }

const IS_WINDOWS = process.platform === 'win32'
// POSIX-only: Windows has no O_NOFOLLOW and does not honour 0o600 modes.
const NOFOLLOW = IS_WINDOWS ? 0 : constants.O_NOFOLLOW

/** CPython's st_mtime: `(double)sec + (double)nsec * 1e-9`, so both clients see the same float. */
export function pythonMtime(mtimeNs: bigint): number {
  const sec = mtimeNs / 1_000_000_000n
  const nsec = mtimeNs % 1_000_000_000n
  return Number(sec) + Number(nsec) * 1e-9
}

export function errorCode(error: unknown): string | undefined {
  return error instanceof Error && 'code' in error && typeof error.code === 'string'
    ? error.code
    : undefined
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

async function lstatOrNull(path: string): Promise<Stats | null> {
  try {
    return await lstat(path)
  } catch (error) {
    if (errorCode(error) === 'ENOENT') {
      return null
    }
    throw error
  }
}

/** Write data to a private temp file beside path, fsync, verify its mode, then rename over path. */
export async function atomicWrite(
  path: string,
  data: Uint8Array,
  mtimeSec?: number
): Promise<void> {
  const tmp = join(
    dirname(path),
    `.${basename(path)}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`
  )
  const flags =
    constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | constants.O_EXCL | NOFOLLOW
  const handle = await open(tmp, flags, PRIVATE_FILE_MODE)
  try {
    try {
      await handle.writeFile(data)
      await handle.sync()
    } finally {
      await handle.close()
    }
    if (!IS_WINDOWS) {
      await chmod(tmp, PRIVATE_FILE_MODE)
      if (((await stat(tmp)).mode & 0o777) !== PRIVATE_FILE_MODE) {
        throw new UnsafeFilesystemError(`filesystem does not honour mode 0600 for ${path}`)
      }
    }
    if (mtimeSec !== undefined) {
      await utimes(tmp, mtimeSec, mtimeSec)
    }
    await rename(tmp, path)
  } catch (error) {
    await unlink(tmp).catch(() => undefined)
    throw error
  }
}

export async function writePrivateFile(path: string, data: Uint8Array): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: PRIVATE_DIR_MODE })
  await atomicWrite(path, data)
}

/** Bytes and mtime of a regular non-symlink file; null if absent or not regular. */
export async function readRegularFile(path: string): Promise<RegularFile | null> {
  let handle
  try {
    const info = await lstat(path)
    if (!info.isFile()) {
      return null
    }
    handle = await open(path, constants.O_RDONLY | NOFOLLOW)
  } catch (error) {
    if (errorCode(error) === 'ENOENT') {
      return null
    }
    throw new ScanError(`cannot read ${path}: ${errorCode(error) ?? 'I/O error'}`)
  }
  try {
    const info = await handle.stat({ bigint: true })
    if (!info.isFile()) {
      return null
    }
    return { data: await handle.readFile(), mtimeSec: pythonMtime(info.mtimeNs) }
  } finally {
    await handle.close()
  }
}

export async function isRealDir(path: string): Promise<boolean> {
  try {
    return (await lstat(path)).isDirectory()
  } catch {
    return false
  }
}

/** Directories under root that ensureDirs would create; refuses non-directories on the way. */
export async function missingDirs(root: string, parts: PathParts): Promise<string[][]> {
  let current = root
  for (let index = 0; index < parts.length; index++) {
    current = join(current, parts[index])
    const info = await lstatOrNull(current)
    if (info === null) {
      const missing: string[][] = []
      for (let end = index; end < parts.length; end++) {
        missing.push(parts.slice(0, end + 1))
      }
      return missing
    }
    if (!info.isDirectory()) {
      throw new UnsafeFilesystemError(`refusing to write through non-directory ${current}`)
    }
  }
  return []
}

/** Create root/parts one level at a time without following symlinks. */
export async function ensureDirs(root: string, parts: PathParts): Promise<string> {
  let current = root
  for (const part of parts) {
    current = join(current, part)
    const info = await lstatOrNull(current)
    if (info === null) {
      await mkdir(current, { mode: PRIVATE_DIR_MODE })
      continue
    }
    if (!info.isDirectory()) {
      throw new UnsafeFilesystemError(`refusing to write through non-directory ${current}`)
    }
  }
  return current
}

/** lstat path; null if absent, error if it exists but is not a regular file. */
export async function regularFileOrNone(path: string): Promise<Stats | null> {
  const info = await lstatOrNull(path)
  if (info !== null && !info.isFile()) {
    throw new UnsafeFilesystemError(`refusing to touch non-regular file ${path}`)
  }
  return info
}
