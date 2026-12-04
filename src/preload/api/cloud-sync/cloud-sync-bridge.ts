import { ipcRenderer } from 'electron'
import type { PreloadApi } from '../../api-types'

export const cloudSyncApi = {
  getStatus: () => ipcRenderer.invoke('cloudSync:getStatus'),
  saveConfig: (input) => ipcRenderer.invoke('cloudSync:saveConfig', input),
  signIn: (input) => ipcRenderer.invoke('cloudSync:signIn', input),
  signOut: () => ipcRenderer.invoke('cloudSync:signOut'),
  generateRecoveryKey: (input) => ipcRenderer.invoke('cloudSync:generateRecoveryKey', input),
  importRecoveryKey: (input) => ipcRenderer.invoke('cloudSync:importRecoveryKey', input),
  exportRecoveryKey: () => ipcRenderer.invoke('cloudSync:exportRecoveryKey'),
  previewPush: (input) => ipcRenderer.invoke('cloudSync:previewPush', input),
  applyPush: (input) => ipcRenderer.invoke('cloudSync:applyPush', input),
  previewRestore: () => ipcRenderer.invoke('cloudSync:previewRestore'),
  applyRestore: (input) => ipcRenderer.invoke('cloudSync:applyRestore', input),
  reconcileRegistration: (input) => ipcRenderer.invoke('cloudSync:reconcileRegistration', input),
  undoSnapshot: (input) => ipcRenderer.invoke('cloudSync:undoSnapshot', input),
  listRemoteFiles: () => ipcRenderer.invoke('cloudSync:listRemoteFiles'),
  listFileVersions: (input) => ipcRenderer.invoke('cloudSync:listFileVersions', input),
  rollbackFile: (input) => ipcRenderer.invoke('cloudSync:rollbackFile', input),
  pause: (input) => ipcRenderer.invoke('cloudSync:pause', input),
  resume: () => ipcRenderer.invoke('cloudSync:resume')
} satisfies PreloadApi['cloudSync']
