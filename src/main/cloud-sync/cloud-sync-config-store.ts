// `<configDir>/config.json`, shared with the Python `orca-sync` client. Orca reads and writes only
// the non-secret connection keys and keeps every other key (`password_file`, `drive_backup_dir`).
import { join } from 'node:path'
import {
  normalizeSupabaseUrl,
  type CloudSyncPublicConfig
} from '../../shared/cloud-sync/cloud-sync-ipc-types'
import { isPlainObject } from '../../shared/cloud-sync/cloud-sync-python-json'
import { CloudSyncError } from '../../shared/cloud-sync/cloud-sync-types'
import { readRegularFile, writePrivateFile } from './cloud-sync-fsutil'

export const CLOUD_SYNC_CONFIG_FILE = 'config.json'
export const CLOUD_SYNC_CONFIG_DIR_ENV = 'ORCA_SYNC_CONFIG_DIR'

/** Plaintext secrets an older or hand-edited config may hold; Orca drops them when it saves. */
const PLAINTEXT_SECRET_KEYS: ReadonlySet<string> = new Set([
  'password',
  'access_token',
  'refresh_token',
  'recovery_key'
])

export const EMPTY_CLOUD_SYNC_CONFIG: CloudSyncPublicConfig = {
  supabaseUrl: '',
  publishableKey: '',
  email: ''
}

export class CloudSyncConfigError extends CloudSyncError {}

/** `$ORCA_SYNC_CONFIG_DIR` when set, else the Python client's `~/.config/orca-sync`. */
export function defaultCloudSyncConfigDir(
  homeDir: string,
  env: NodeJS.ProcessEnv = process.env
): string {
  const override = env[CLOUD_SYNC_CONFIG_DIR_ENV]?.trim()
  return override ? override : join(homeDir, '.config', 'orca-sync')
}

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')

async function readRawConfig(configDir: string): Promise<Record<string, unknown>> {
  const path = join(configDir, CLOUD_SYNC_CONFIG_FILE)
  const loaded = await readRegularFile(path)
  if (loaded === null) {
    return {}
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(loaded.data))
  } catch {
    throw new CloudSyncConfigError(`${path} is not valid JSON`)
  }
  if (!isPlainObject(parsed)) {
    throw new CloudSyncConfigError(`${path} must contain a JSON object`)
  }
  return parsed
}

/** The connection settings; an invalid stored URL reads as not configured. */
export async function loadCloudSyncConfig(configDir: string): Promise<CloudSyncPublicConfig> {
  const raw = await readRawConfig(configDir)
  return {
    supabaseUrl: normalizeSupabaseUrl(text(raw.supabase_url)) ?? '',
    publishableKey: text(raw.publishable_key),
    email: text(raw.email)
  }
}

export function validateCloudSyncConfig(config: CloudSyncPublicConfig): CloudSyncPublicConfig {
  const supabaseUrl = normalizeSupabaseUrl(config.supabaseUrl)
  if (supabaseUrl === null) {
    throw new CloudSyncConfigError('Supabase URL must be an https:// address')
  }
  const publishableKey = config.publishableKey.trim()
  if (/\s/.test(publishableKey)) {
    throw new CloudSyncConfigError('Supabase publishable key cannot contain spaces')
  }
  return { supabaseUrl, publishableKey, email: config.email.trim() }
}

/** Writes the three connection keys in place, keeping every other non-secret key and its order. */
export async function saveCloudSyncConfig(
  configDir: string,
  config: CloudSyncPublicConfig
): Promise<CloudSyncPublicConfig> {
  const valid = validateCloudSyncConfig(config)
  const raw = await readRawConfig(configDir)
  const kept = Object.entries(raw).filter(([key]) => !PLAINTEXT_SECRET_KEYS.has(key))
  const next: Record<string, unknown> = {
    ...Object.fromEntries(kept),
    supabase_url: valid.supabaseUrl,
    publishable_key: valid.publishableKey,
    email: valid.email
  }
  // Key order is kept as Python's json.dump left it (pythonJsonDumps would sort).
  const payload = `${JSON.stringify(next, null, 2)}\n`
  await writePrivateFile(join(configDir, CLOUD_SYNC_CONFIG_FILE), Buffer.from(payload, 'utf8'))
  return valid
}
