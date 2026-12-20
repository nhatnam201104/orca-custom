// `cloudSync:*` handlers: only Orca's own window may call them, every argument is parsed with the
// contract's schema, and failures cross back as scrubbed messages.
import type { IpcMainInvokeEvent } from 'electron'
import type { CloudSyncIpcChannel } from '../../../shared/cloud-sync/cloud-sync-ipc-channels'
import {
  ApplyRestoreInputSchema,
  GenerateKeyInputSchema,
  ImportKeyInputSchema,
  ListVersionsInputSchema,
  PauseInputSchema,
  PushInputSchema,
  ReconcileInputSchema,
  RollbackFileInputSchema,
  SaveConfigInputSchema,
  SignInInputSchema,
  UndoInputSchema
} from '../../../shared/cloud-sync/cloud-sync-ipc-types'
import type { CloudSyncService } from '../../cloud-sync/cloud-sync-service'
import type { IpcHandleRegistrar } from '../lazy-ipc-handle-group'
import type { FullTrustRendererSender } from '../renderer-requests/main-renderer-sender-trust'
import { sanitizeCloudSyncError } from './cloud-sync-ipc-errors'

export type CloudSyncIpcDeps = {
  readonly service: () => CloudSyncService
  readonly isTrustedSender: (sender: FullTrustRendererSender) => boolean
  readonly logError?: (channel: string, message: string) => void
}

type Handler = (service: CloudSyncService, input: unknown) => Promise<unknown>

/** Secret-bearing fields of an input, scrubbed from any error the call raises. */
function secretsIn(input: unknown): string[] {
  if (typeof input !== 'object' || input === null) {
    return []
  }
  const values = [
    'password' in input ? input.password : undefined,
    'recoveryKeyB64' in input ? input.recoveryKeyB64 : undefined
  ]
  return values.flatMap((value) => (typeof value === 'string' ? [value, value.trim()] : []))
}

const HANDLERS: Readonly<Record<CloudSyncIpcChannel, Handler>> = {
  'cloudSync:getStatus': (service) => service.getStatus(),
  'cloudSync:saveConfig': (service, input) =>
    service.saveConfig(SaveConfigInputSchema.parse(input)),
  'cloudSync:signIn': (service, input) => service.signIn(SignInInputSchema.parse(input)),
  'cloudSync:signOut': (service) => service.signOut(),
  'cloudSync:generateRecoveryKey': (service, input) =>
    service.generateRecoveryKey(GenerateKeyInputSchema.parse(input).replaceExisting),
  'cloudSync:importRecoveryKey': (service, input) =>
    service.importRecoveryKey(ImportKeyInputSchema.parse(input).recoveryKeyB64),
  'cloudSync:exportRecoveryKey': (service) => service.exportRecoveryKey(),
  'cloudSync:previewPush': (service, input) =>
    service.previewPush(PushInputSchema.parse(input).prune),
  'cloudSync:applyPush': (service, input) => service.applyPush(PushInputSchema.parse(input).prune),
  'cloudSync:previewRestore': (service) => service.previewRestore(),
  'cloudSync:applyRestore': (service, input) => {
    const { prefer, resolutions } = ApplyRestoreInputSchema.parse(input ?? {})
    return service.applyRestore(prefer, resolutions)
  },
  'cloudSync:reconcileRegistration': (service, input) =>
    service.reconcileRegistration(ReconcileInputSchema.parse(input).resolutions),
  'cloudSync:undoSnapshot': (service, input) =>
    service.undoSnapshot(UndoInputSchema.parse(input ?? {}).name),
  'cloudSync:listRemoteFiles': (service) => service.listRemoteFiles(),
  'cloudSync:listFileVersions': (service, input) =>
    service.listFileVersions(ListVersionsInputSchema.parse(input)),
  'cloudSync:rollbackFile': (service, input) => {
    const { version, ...fileKey } = RollbackFileInputSchema.parse(input)
    return service.rollbackFile(fileKey, version)
  },
  'cloudSync:pause': (service, input) => service.pause(PauseInputSchema.parse(input ?? {}).reason),
  'cloudSync:resume': (service) => service.resume()
}

export const CLOUD_SYNC_UNTRUSTED_SENDER = 'Cloud Sync is available only in the Orca window.'

export function registerCloudSyncHandlers(ipc: IpcHandleRegistrar, deps: CloudSyncIpcDeps): void {
  for (const [channel, handler] of Object.entries(HANDLERS)) {
    ipc.handle(channel, async (event: IpcMainInvokeEvent, input: unknown) => {
      if (!deps.isTrustedSender(event.sender)) {
        throw new Error(CLOUD_SYNC_UNTRUSTED_SENDER)
      }
      try {
        return await handler(deps.service(), input)
      } catch (error) {
        const safe = sanitizeCloudSyncError(error, secretsIn(input))
        deps.logError?.(channel, safe.message)
        throw safe
      }
    })
  }
}
