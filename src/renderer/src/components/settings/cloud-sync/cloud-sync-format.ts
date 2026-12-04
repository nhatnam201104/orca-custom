import type { CloudSyncFileEntry } from '../../../../../shared/cloud-sync/cloud-sync-ipc-types'

/** A server or snapshot ISO time in the UI locale; the raw text when it does not parse. */
export function formatCloudSyncTime(iso: string | null | undefined, locale: string): string {
  if (!iso) {
    return ''
  }
  const time = Date.parse(iso)
  if (Number.isNaN(time)) {
    return iso
  }
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(time)
}

export function cloudSyncEntryKey(entry: CloudSyncFileEntry): string {
  return `${entry.scope}\n${entry.owner}\n${entry.path}`
}
