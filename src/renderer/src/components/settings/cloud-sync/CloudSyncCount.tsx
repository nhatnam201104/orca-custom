/** One labelled number in a preview's summary row. */
export function CloudSyncCount({
  label,
  value
}: {
  label: string
  value: number
}): React.JSX.Element {
  return (
    <div className="rounded-md border border-border px-3 py-2">
      <div className="text-2xs text-muted-foreground">{label}</div>
      <div className="text-lg font-semibold tabular-nums">{value}</div>
    </div>
  )
}
