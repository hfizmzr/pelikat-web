'use client'

import { useMemo, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Save } from 'lucide-react'
import { updateEventShirtInventory } from '@/components/events/actions'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Progress } from '@/components/ui/progress'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'

type InventoryRow = {
  size: string
  demand: number
  initialQty: number
  claimedQty: number
}

type RepcInventoryFormProps = {
  eventId: string
  rows: InventoryRow[]
}

function clampQuantity(value: string, minimum: number) {
  if (value.trim() === '') return minimum

  const parsed = Number.parseInt(value, 10)
  if (!Number.isFinite(parsed)) return minimum

  return Math.max(minimum, parsed)
}

export function RepcInventoryForm({ eventId, rows }: RepcInventoryFormProps) {
  const router = useRouter()
  const [isPending, startTransition] = useTransition()
  const [quantities, setQuantities] = useState<Record<string, number>>(() =>
    Object.fromEntries(rows.map((row) => [row.size, row.initialQty]))
  )

  const totals = useMemo(() => {
    return rows.reduce(
      (acc, row) => {
        const initialQty = quantities[row.size] ?? row.initialQty
        acc.demand += row.demand
        acc.initial += initialQty
        acc.claimed += row.claimedQty
        acc.remaining += Math.max(initialQty - row.claimedQty, 0)
        return acc
      },
      { demand: 0, initial: 0, claimed: 0, remaining: 0 }
    )
  }, [quantities, rows])

  const claimedPercent =
    totals.initial > 0 ? Math.min(Math.round((totals.claimed / totals.initial) * 100), 100) : 0

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const formData = new FormData(event.currentTarget)

    startTransition(async () => {
      try {
        await updateEventShirtInventory(eventId, formData)
        toast.success('REPC shirt inventory saved')
        router.refresh()
      } catch (error) {
        toast.error(error instanceof Error ? error.message : 'Could not save shirt inventory')
      }
    })
  }

  return (
    <form onSubmit={handleSubmit} className="@container flex flex-col gap-5">
      <div>
        <div className="mb-2 flex items-center justify-between gap-3">
          <span className="text-muted-foreground">Collection progress</span>
          <span className="font-semibold tabular-nums">
            {totals.claimed} of {totals.initial} claimed · {claimedPercent}%
          </span>
        </div>
        <Progress value={claimedPercent} aria-label="Collection progress" />
        <p className="mt-2 text-[13px] text-muted-foreground tabular-nums">{totals.remaining} remaining</p>
      </div>

      {/* Every count but the prepared one folds under the size on a narrow card. */}
      <Table>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead>Size</TableHead>
            <TableHead className="hidden text-right @lg:table-cell">Requested</TableHead>
            <TableHead className="hidden text-right @lg:table-cell">Claimed</TableHead>
            <TableHead className="hidden text-right @lg:table-cell">Remaining</TableHead>
            <TableHead className="text-right">Prepared qty</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => {
            const initialQty = quantities[row.size] ?? row.initialQty
            const remainingQty = Math.max(initialQty - row.claimedQty, 0)

            return (
              <TableRow key={row.size}>
                <TableCell className="whitespace-normal">
                  <p className="font-medium">{row.size}</p>
                  <p className="text-[13px] tabular-nums text-muted-foreground @lg:hidden">
                    <span className="block whitespace-nowrap">{row.demand} requested · {row.claimedQty} claimed</span>
                    <span className="block whitespace-nowrap">{remainingQty} remaining</span>
                  </p>
                </TableCell>
                <TableCell className="hidden text-right tabular-nums @lg:table-cell">{row.demand}</TableCell>
                <TableCell className="hidden text-right tabular-nums @lg:table-cell">{row.claimedQty}</TableCell>
                <TableCell className="hidden text-right tabular-nums @lg:table-cell">{remainingQty}</TableCell>
                <TableCell>
                  <Label htmlFor={`initial_qty_${row.size}`} className="sr-only">
                    {row.size} prepared quantity
                  </Label>
                  <Input
                    id={`initial_qty_${row.size}`}
                    name={`initial_qty_${row.size}`}
                    type="number"
                    min={row.claimedQty}
                    value={initialQty}
                    onChange={(event) =>
                      setQuantities((current) => ({
                        ...current,
                        [row.size]: clampQuantity(event.target.value, row.claimedQty),
                      }))
                    }
                    className="ml-auto block w-24 text-right tabular-nums"
                    disabled={isPending}
                  />
                </TableCell>
              </TableRow>
            )
          })}
        </TableBody>
      </Table>

      <div className="flex justify-end">
        <Button type="submit" disabled={isPending}>
          <Save />
          {isPending ? 'Saving...' : 'Save inventory'}
        </Button>
      </div>
    </form>
  )
}
