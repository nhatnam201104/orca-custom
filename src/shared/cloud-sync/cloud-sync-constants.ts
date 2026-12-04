// Protocol constants shared with the Python `orca-sync` client; changing any value breaks interop.

export const BOT_SCOPE = 'bot'
export const SKILL_SCOPE = 'global_skill'
export const AGENT_SCOPE = 'global_agent'
export const RULE_SCOPE = 'global_rule'
export const MCP_SCOPE = 'mcp_server'
export const SYNC_SCOPES = [BOT_SCOPE, SKILL_SCOPE, AGENT_SCOPE, RULE_SCOPE, MCP_SCOPE] as const

export const CLAUDE_OWNER = 'claude'
export const MCP_PATH = 'mcp-servers.json'
export const CLAUDE_JSON = '.claude.json'
export const BOTS_DIR: readonly string[] = ['.config', 'Orca MSW', 'bots']
export const MCP_DIR: readonly string[] = ['.config', 'orca-sync']
export const GLOBAL_DIRS: Readonly<Record<string, readonly string[]>> = {
  [SKILL_SCOPE]: ['.claude', 'skills'],
  [AGENT_SCOPE]: ['.claude', 'agents'],
  [RULE_SCOPE]: ['.claude', 'rules']
}

export const BOT_JSON = 'bot.json'
export const BOT_ROOT_FILES: ReadonlySet<string> = new Set(['SOUL.md', 'MEMORY.md', BOT_JSON])
export const BOT_SUBTREES: ReadonlySet<string> = new Set(['memory', 'skills'])

export const EXCLUDED_DIRS: ReadonlySet<string> = new Set([
  '.git',
  '.trash',
  'synced',
  '__pycache__',
  'node_modules',
  '.venv',
  'venv',
  '.ruff_cache',
  '.agents',
  '.claude',
  '.openhands',
  'Cache',
  'Code Cache',
  'GPUCache',
  'IndexedDB',
  'Local Storage',
  'Partitions',
  'logs',
  'chat-scratch',
  'profiles'
])
export const FORBIDDEN_NAMES: ReadonlySet<string> = new Set([
  'AGENTS.md',
  'CLAUDE.md',
  'orca-e2ee-keypair.json',
  'agent-session-authority.key',
  'recovery.key',
  'supabase-password',
  'Cookies',
  'Cookies-journal',
  'Local State',
  'Preferences',
  'Trust Tokens',
  'Trust Tokens-journal'
])
export const FORBIDDEN_SUFFIXES: readonly string[] = [
  '.sealed',
  '.env',
  '.sqlite',
  '.sqlite3',
  '.sqlite-wal',
  '.sqlite-shm',
  '.db',
  '.db-wal',
  '.db-shm',
  '.db-journal',
  '.key',
  '.pem',
  '.p12',
  '.pfx',
  '.enc',
  '.pyc',
  '.pyo',
  '.conflict'
]
export const FORBIDDEN_SUBSTRINGS: readonly string[] = [
  'cookie',
  'token',
  'bot-items',
  'bot-work',
  'chat-scratch',
  'agent-session',
  'browser-passwords',
  'secret-protection',
  'credential'
]
export const REMOTE_SIDECAR_MARKER = '.remote-'
export const CONFLICT_SUFFIX = '.conflict'
export const BOT_JSON_ALLOWED_KEYS: ReadonlySet<string> = new Set([
  'id',
  'name',
  'agent',
  'avatar',
  'avatarColor',
  'avatarOutfit',
  'generatedOverMascot',
  'avatarRevision',
  'avatarRevisionEpoch',
  'members',
  'skillProjects'
])
export const BOT_JSON_SENSITIVE_KEY_PATTERNS: readonly string[] = [
  'token',
  'key',
  'secret',
  'password',
  'passwd',
  'webhook',
  'url',
  'cookie',
  'auth',
  'credential'
]
export const MCP_URL_SCHEMES: readonly string[] = ['http', 'https']

export const KEY_BYTES = 32
export const NONCE_BYTES = 12
export const AUTH_TAG_BYTES = 16
export const FINGERPRINT_CHARS = 12

export const SYNC_BATCH_SIZE = 25
export const SUPABASE_PAGE_SIZE = 1000
export const SUPABASE_TIMEOUT_MS = 30_000
export const SUPABASE_MAX_ERROR_CHARS = 200
export const FILES_TABLE = 'sync_files'
export const VERSIONS_TABLE = 'sync_file_versions'
export const LOG_TABLE = 'sync_log'
export const FILES_CONFLICT_KEY = 'user_id,scope,owner,path'
export const MISSING_TABLE_CODES: readonly string[] = ['PGRST205', '42P01']

export const REMOTE_META_COLUMNS = ['scope', 'owner', 'path', 'sha256', 'deleted'] as const
export const RESTORE_COLUMNS = [
  'scope',
  'owner',
  'path',
  'ciphertext',
  'nonce',
  'sha256',
  'updated_at'
] as const
export const VERSION_LIST_COLUMNS = [
  'version',
  'created_at',
  'deleted',
  'sha256',
  'updated_by_device'
] as const
export const VERSION_FULL_COLUMNS = [...VERSION_LIST_COLUMNS, 'ciphertext', 'nonce'] as const

export const PREFER_MODES = ['local', 'remote', 'newer'] as const
export const DEFAULT_PREFER_MODE = 'local'

export const BACKUPS_DIR = 'backups'
export const SNAPSHOT_MANIFEST_FILE = 'manifest.json'
export const SNAPSHOT_FILES_DIR = 'files'
export const STATE_FILE = 'state.json'
export const PRIVATE_FILE_MODE = 0o600
export const PRIVATE_DIR_MODE = 0o700

export const ROLLBACK_MIGRATION_HINT =
  'version history is unavailable: the server migration ' +
  'sql/001_sync_file_versions.sql has not been applied yet'
