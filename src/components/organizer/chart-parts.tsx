/** Shared look of the organizer charts. Colours come from the --chart-* tokens in globals.css. */
export const AXIS_TICK = { fill: 'var(--muted-foreground)', fontSize: 12 }
export const HOVER_CURSOR = { fill: 'var(--accent)', opacity: 0.4 }

type TooltipEntry = { color?: string; name?: string; value?: number | string }

export function ChartTooltip({
  active,
  payload,
  label,
  formatValue = (value) => value,
}: {
  active?: boolean
  payload?: TooltipEntry[]
  label?: string
  formatValue?: (value: number | string | undefined) => React.ReactNode
}) {
  if (!active || !payload?.length) return null
  return (
    <div className="rounded-xl bg-popover px-3.5 py-2.5 text-[13px] text-popover-foreground shadow-lg">
      {label && <p className="mb-1 font-semibold">{label}</p>}
      {payload.map((entry, index) => (
        <div key={index} className="flex items-center gap-2">
          <span aria-hidden="true" className="size-2 rounded-full" style={{ backgroundColor: entry.color }} />
          <span className="text-muted-foreground">{entry.name}</span>
          <span className="font-medium tabular-nums">{formatValue(entry.value)}</span>
        </div>
      ))}
    </div>
  )
}

export const legendText = (value: string) => <span className="text-[13px] text-muted-foreground">{value}</span>
