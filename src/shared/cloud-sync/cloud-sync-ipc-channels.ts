// Every renderer-to-main Cloud Sync channel; main registers them lazily, preload wraps each one.
export const CLOUD_SYNC_IPC_CHANNELS = [
  'cloudSync:getStatus',
  'cloudSync:saveConfig',
  'cloudSync:signIn',
  'cloudSync:signOut',
  'cloudSync:generateRecoveryKey',
  'cloudSync:importRecoveryKey',
  'cloudSync:exportRecoveryKey',
  'cloudSync:previewPush',
  'cloudSync:applyPush',
  'cloudSync:previewRestore',
  'cloudSync:applyRestore',
  'cloudSync:reconcileRegistration',
  'cloudSync:undoSnapshot',
  'cloudSync:listRemoteFiles',
  'cloudSync:listFileVersions',
  'cloudSync:rollbackFile',
  'cloudSync:pause',
  'cloudSync:resume'
] as const

export type CloudSyncIpcChannel = (typeof CLOUD_SYNC_IPC_CHANNELS)[number]
