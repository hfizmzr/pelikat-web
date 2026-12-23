'use client'

import { useMemo, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { AlertTriangle, Loader2, PackageOpen, Save, type LucideIcon } from 'lucide-react'
import { toast } from 'sonner'
import { EmptyState } from '@/components/app/empty-state'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { StatusTag, type StatusTone } from '@/components/ui/status-tag'
import { Switch } from '@/components/ui/switch'
import { Label } from '@/components/ui/label'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { updateMerchVariantStock } from '@/components/merch/actions'
import { stockLevel, variantLabel, type MerchProduct, type StockLevel } from '@/lib/merch'
import { cn } from '@/lib/utils'

const LEVEL_TAG: Record<StockLevel, { label: string; tone: StatusTone; icon?: LucideIcon }> = {
  out: { label: 'Sold out', tone: 'destructive' },
  low: { label: 'Low stock', tone: 'warning', icon: AlertTriangle },
  ok: { label: 'In stock', tone: 'success' },
}

function LevelTag({ level }: { level: StockLevel }) {
  const { label, tone, icon } = LEVEL_TAG[level]
  return <StatusTag tone={tone} icon={icon}>{label}</StatusTag>
}

type InventoryRow = {
  id: string
  productName: string
  variant: string
  stock: number
  threshold: number
}

export function InventoryTable({ products }: { products: MerchProduct[] }) {
  const router = useRouter()
  const [isPending, startTransition] = useTransition()
  const [alertsOnly, setAlertsOnly] = useState(false)
  const [drafts, setDrafts] = useState<Record<string, string>>({})

  const rows = useMemo<InventoryRow[]>(
    () =>
      products.flatMap((p) =>
        p.merch_variants.map((v) => ({
          id: v.id,
          productName: p.name,
          variant: variantLabel(v),
          stock: v.stock,
          threshold: p.low_stock_threshold,
        }))
      ),
    [products]
  )

  const alertCount = rows.filter((r) => stockLevel(r.stock, r.threshold) !== 'ok').length
  const visibleRows = alertsOnly ? rows.filter((r) => stockLevel(r.stock, r.threshold) !== 'ok') : rows

  const changes = rows
    .filter((r) => drafts[r.id] !== undefined && drafts[r.id] !== '' && Number(drafts[r.id]) !== r.stock)
    .map((r) => ({ id: r.id, stock: Number.parseInt(drafts[r.id], 10) }))

  const handleSave = () => {
    startTransition(async () => {
      const result = await updateMerchVariantStock(changes)
      if (!result.ok) {
        toast.error(result.error)
        return
      }
      toast.success(`Stock updated for ${changes.length} variant${changes.length !== 1 ? 's' : ''}`)
      setDrafts({})
      router.refresh()
    })
  }

  if (rows.length === 0) {
    return (
      <EmptyState icon={PackageOpen} title="No stock yet">
        Add a product to start tracking stock.
      </EmptyState>
    )
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
        {alertCount > 0 ? (
          <p className="flex items-center gap-2 text-sm font-medium text-warning">
            <AlertTriangle aria-hidden="true" className="size-4" />
            {alertCount} variant{alertCount !== 1 ? 's' : ''} low or sold out
          </p>
        ) : (
          <p className="text-sm text-muted-foreground">All variants above their low-stock threshold.</p>
        )}
        <Label htmlFor="alerts-only" className="min-h-11 cursor-pointer gap-3">
          Low stock only
          <Switch id="alerts-only" checked={alertsOnly} onCheckedChange={setAlertsOnly} />
        </Label>
      </div>

      <div className="rounded-3xl bg-card p-2">
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead>Product</TableHead>
              <TableHead className="max-sm:hidden">Variant</TableHead>
              <TableHead className="text-right max-sm:hidden">Alert at</TableHead>
              <TableHead className="max-sm:hidden">Status</TableHead>
              <TableHead className="w-28 text-right">Stock</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {visibleRows.map((row) => {
              const draft = drafts[row.id]
              const effectiveStock = draft !== undefined && draft !== '' ? Number(draft) : row.stock
              const level = stockLevel(effectiveStock, row.threshold)
              const changed = draft !== undefined && draft !== '' && Number(draft) !== row.stock

              return (
                <TableRow key={row.id}>
                  <TableCell className="whitespace-normal">
                    <p className="font-medium wrap-break-word">{row.productName}</p>
                    {/* The three columns a phone has no room for. */}
                    <div className="mt-1 sm:hidden">
                      <p className="mb-1.5 text-[13px] text-muted-foreground">
                        {row.variant} · alert at {row.threshold}
                      </p>
                      <LevelTag level={level} />
                    </div>
                  </TableCell>
                  <TableCell className="max-sm:hidden">{row.variant}</TableCell>
                  <TableCell className="text-right tabular-nums text-muted-foreground max-sm:hidden">{row.threshold}</TableCell>
                  <TableCell className="max-sm:hidden">
                    <LevelTag level={level} />
                  </TableCell>
                  <TableCell>
                    <Input
                      aria-label={`${row.productName} ${row.variant} stock`}
                      type="number"
                      inputMode="numeric"
                      min={0}
                      step={1}
                      value={draft ?? String(row.stock)}
                      onChange={(e) => setDrafts((d) => ({ ...d, [row.id]: e.target.value }))}
                      className={cn('ml-auto w-24 text-right tabular-nums', changed && 'border-primary ring-1 ring-primary')}
                      disabled={isPending}
                    />
                  </TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
      </div>

      <div className="flex justify-end gap-2">
        {changes.length > 0 && (
          <Button variant="outline" onClick={() => setDrafts({})} disabled={isPending}>
            Discard
          </Button>
        )}
        <Button onClick={handleSave} disabled={isPending || changes.length === 0}>
          {isPending ? <Loader2 className="animate-spin" /> : <Save aria-hidden="true" />}
          Save {changes.length > 0 ? `${changes.length} change${changes.length !== 1 ? 's' : ''}` : 'stock'}
        </Button>
      </div>
    </div>
  )
}
