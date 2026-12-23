import { TriangleAlert } from 'lucide-react'
import { Card } from '@/components/ui/card'
import { cn } from '@/lib/utils'

export type ShirtStockRow = { size: string; remaining: number }

const LOW_STOCK = 5

/** Race-kit shirts left per size, shown next to the scanner. */
export function ShirtStock({ stock }: { stock: ShirtStockRow[] }) {
  if (stock.length === 0) return null
  const out = stock.filter((s) => s.remaining <= 0).map((s) => s.size)
  const low = stock.filter((s) => s.remaining > 0 && s.remaining <= LOW_STOCK).map((s) => s.size)
  const warning = [out.length > 0 && `Out of ${out.join(', ')}`, low.length > 0 && `Running low on ${low.join(', ')}`]
    .filter(Boolean)
    .join('. ')

  return (
    <Card role="region" aria-label="Shirts left" className="gap-3 px-6">
      <h2 className="text-lg font-semibold">Shirts left</h2>
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(88px,1fr))] gap-2">
        {stock.map((s) => (
          <li
            key={s.size}
            className={cn(
              'flex items-baseline justify-between gap-2 rounded-[14px] px-3.5 py-2.5',
              s.remaining > 0 ? 'bg-muted' : 'bg-attention text-attention-foreground',
            )}
          >
            <span className="font-medium">
              {s.size}
              <span className="sr-only">: </span>
            </span>
            <span className="text-xl font-semibold tabular-nums">{s.remaining}</span>
          </li>
        ))}
      </ul>
      {warning && (
        <p className="flex items-center gap-2 text-[14px] font-medium text-warning">
          <TriangleAlert className="size-4 shrink-0" aria-hidden="true" />
          {warning}
        </p>
      )}
    </Card>
  )
}
