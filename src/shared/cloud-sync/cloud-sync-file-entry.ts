// Labels a synced file key for display: where it lives locally, never its contents.
import { AGENT_SCOPE, BOT_SCOPE, MCP_SCOPE, RULE_SCOPE, SKILL_SCOPE } from './cloud-sync-constants'
import { compareFileKeys, isSyncScope } from './cloud-sync-filters-pure'
import type { CloudSyncFileEntry } from './cloud-sync-ipc-types'
import type { FileKey, SyncScope } from './cloud-sync-types'

const SCOPE_PREFIX: Readonly<Record<SyncScope, string>> = {
  [BOT_SCOPE]: 'bots',
  [SKILL_SCOPE]: 'skills',
  [AGENT_SCOPE]: 'agents',
  [RULE_SCOPE]: 'rules',
  [MCP_SCOPE]: 'mcp'
}

export function cloudSyncFileLabel(scope: SyncScope, owner: string, path: string): string {
  return scope === BOT_SCOPE
    ? `${SCOPE_PREFIX[scope]}/${owner}/${path}`
    : `${SCOPE_PREFIX[scope]}/${path}`
}

/** Display entries sorted like the sync engine sorts keys; unknown scopes are dropped. */
export function cloudSyncFileEntries(keys: readonly FileKey[]): CloudSyncFileEntry[] {
  const entries: CloudSyncFileEntry[] = []
  for (const key of [...keys].sort(compareFileKeys)) {
    if (isSyncScope(key.scope)) {
      const { scope, owner, path } = key
      entries.push({ scope, owner, path, label: cloudSyncFileLabel(scope, owner, path) })
    }
  }
  return entries
}
