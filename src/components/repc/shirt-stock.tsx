import { Shirt } from 'lucide-react'

export type ShirtStockRow = { size: string; remaining: number }

/** Race-kit shirts left per size, shown next to the scanner. */
export function ShirtStock({ stock }: { stock: ShirtStockRow[] }) {
  if (stock.length === 0) return null
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <Shirt className="h-4 w-4 text-muted-foreground" aria-hidden />
      <span className="text-muted-foreground">Shirts left</span>
      {stock.map((s) => (
        <span
          key={s.size}
          className={`rounded-md px-2 py-0.5 tabular-nums ${s.remaining > 0 ? 'bg-muted' : 'bg-destructive/10 text-destructive'}`}
        >
          {s.size}: {s.remaining}
        </span>
      ))}
    </div>
  )
}
