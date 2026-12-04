// Wires the Cloud Sync service to this Orca: its bots root, bot controller, bot groups and keychain.
import { app } from 'electron'
import { hostname, homedir } from 'node:os'
import { join } from 'node:path'
import { restoreBotGroup } from '../../bots/bot-group-restore'
import { runtimeBotGroups } from '../../bots/bot-group-runtime'
import { botsRootFolder } from '../../bots/bot-home'
import { defaultCloudSyncConfigDir } from '../../cloud-sync/cloud-sync-config-store'
import { CloudSyncSecretVault } from '../../cloud-sync/cloud-sync-secret-vault'
import { CloudSyncService } from '../../cloud-sync/cloud-sync-service'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'

const FALLBACK_DEVICE = 'orca-desktop'

/** Sealed with this profile's keychain key, so the vault lives in the profile's data folder. */
export function cloudSyncVaultPath(userData: string): string {
  return join(userData, 'cloud-sync', 'secrets.json')
}

export function createDesktopCloudSyncService(runtime: OrcaRuntimeService): CloudSyncService {
  const groups = runtimeBotGroups(runtime)
  return new CloudSyncService({
    homeDir: () => homedir(),
    botsRoot: () => botsRootFolder(),
    configDir: () => defaultCloudSyncConfigDir(homedir()),
    device: () => hostname() || FALLBACK_DEVICE,
    vault: new CloudSyncSecretVault({ filePath: cloudSyncVaultPath(app.getPath('userData')) }),
    bots: runtime.bots,
    groups: {
      store: groups.store,
      runtime: groups.runtime,
      restore: (input) => restoreBotGroup(groups, input)
    }
  })
}
