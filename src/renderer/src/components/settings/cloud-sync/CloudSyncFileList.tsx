import type { CloudSyncFileEntry } from '../../../../../shared/cloud-sync/cloud-sync-ipc-types'
import { cloudSyncEntryKey } from './cloud-sync-format'

/** A titled, counted list of synced paths; long lists scroll inside a fixed height. */
export function CloudSyncFileList({
  title,
  entries,
  testId
}: {
  title: string
  entries: readonly CloudSyncFileEntry[]
  testId?: string
}): React.JSX.Element {
  return (
    <section data-testid={testId} className="min-w-0 space-y-1.5">
      <h4 className="flex items-baseline justify-between gap-2 text-xs font-medium text-muted-foreground">
        <span>{title}</span>
        <span className="tabular-nums text-foreground">{entries.length}</span>
      </h4>
      {entries.length > 0 ? (
        <ul className="scrollbar-sleek max-h-40 space-y-0.5 overflow-y-auto rounded-md border border-border bg-background/40 px-2 py-1.5">
          {entries.map((entry) => (
            <li
              key={cloudSyncEntryKey(entry)}
              title={entry.label}
              className="truncate font-mono text-2xs text-muted-foreground"
            >
              {entry.label}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  )
}
