import { CLOUD_SYNC_IPC_CHANNELS } from '../../../shared/cloud-sync/cloud-sync-ipc-channels'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { registerLazyIpcHandleGroup } from '../lazy-ipc-handle-group'

/** Cloud Sync's crypto, Supabase client and bot wiring load on the first Settings call. */
export function registerLazyCloudSyncHandlers(runtime: OrcaRuntimeService): void {
  registerLazyIpcHandleGroup(CLOUD_SYNC_IPC_CHANNELS, async (ipc) => {
    const [
      { registerCloudSyncHandlers },
      { createDesktopCloudSyncService },
      { isFullTrustRendererSender }
    ] = await Promise.all([
      import('./cloud-sync-ipc'),
      import('./cloud-sync-desktop-service'),
      import('../renderer-requests/main-renderer-sender-trust')
    ])
    let service: ReturnType<typeof createDesktopCloudSyncService> | null = null
    registerCloudSyncHandlers(ipc, {
      // Built on first use: the bot-group store opens the orchestration database.
      service: () => (service ??= createDesktopCloudSyncService(runtime)),
      isTrustedSender: isFullTrustRendererSender,
      logError: (channel, message) => console.warn(`[cloud-sync] ${channel} failed: ${message}`)
    })
  })
}
