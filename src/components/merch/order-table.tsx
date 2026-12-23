'use client'

import { EmptyState } from '@/components/app/empty-state'
import { StatusTag } from '@/components/ui/status-tag'
import { useMemo, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { CheckCheck, Loader2, MapPin, MoreHorizontal, PackageCheck, ReceiptText, Search, Truck } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { shipMerchOrder, updateMerchOrderStatus } from '@/components/merch/actions'
import {
  MERCH_ORDER_STATUSES,
  MERCH_ORDER_STATUS_META,
  MERCH_RUNNER_STATUS_META,
  formatRM,
  formatShippingAddress,
  merchStatusTransitions,
  type MerchFulfillmentMethod,
  type MerchOrderStatus,
  type MerchShippingAddress,
} from '@/lib/merch'
import { cn } from '@/lib/utils'

export type OrderRow = {
  id: string
  orderNumber: string
  status: MerchOrderStatus
  total: number
  createdAt: string
  runnerName: string
  bibNumber: string | null
  eventName?: string | null
  fulfillmentMethod: MerchFulfillmentMethod
  /** Part of a runner checkout: a pending order can't be cancelled on its own */
  inCheckout: boolean
  shippingAddress: MerchShippingAddress | null
  deliveryFee: number
  courierName: string | null
  trackingNumber: string | null
  items: { label: string; quantity: number }[]
}

const ACTION_LABEL: Record<MerchOrderStatus, string> = {
  pending: 'Mark pending',
  confirmed: 'Undo ready (back to confirmed)',
  ready: 'Mark ready for collection',
  collected: 'Mark collected',
  shipped: 'Mark shipped',
  delivered: 'Mark delivered',
  cancelled: 'Cancel order',
}

function actionLabel(from: MerchOrderStatus, to: MerchOrderStatus) {
  if (from === 'collected' && to === 'ready') return 'Undo collected (back to ready)'
  if (from === 'shipped' && to === 'confirmed') return 'Undo shipped (back to confirmed)'
  return ACTION_LABEL[to]
}

function transitionsFor(order: OrderRow) {
  return merchStatusTransitions({
    status: order.status,
    fulfillmentMethod: order.fulfillmentMethod,
    inCheckout: order.inCheckout,
  })
}

type Filter = 'all' | MerchOrderStatus

function StatusBadge({ status }: { status: MerchOrderStatus }) {
  const { label, tone } = MERCH_ORDER_STATUS_META[status]
  return (
    <StatusTag tone={tone} icon={MERCH_RUNNER_STATUS_META[status].icon}>
      {label}
    </StatusTag>
  )
}

/** The label around the box gives it a finger-sized tap area. */
function SelectBox({ className, ...props }: Omit<React.ComponentProps<'input'>, 'type'>) {
  return (
    <label className={cn('flex size-11 shrink-0 cursor-pointer items-center justify-center', className)}>
      <input type="checkbox" className="size-[18px] cursor-pointer accent-primary" {...props} />
    </label>
  )
}

function formatDate(value: string) {
  return new Date(value).toLocaleString('en-MY', {
    timeZone: 'Asia/Kuala_Lumpur',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  })
}

export function OrderTable({ orders }: { orders: OrderRow[] }) {
  const router = useRouter()
  const [isPending, startTransition] = useTransition()
  const [filter, setFilter] = useState<Filter>('all')
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [cancelTarget, setCancelTarget] = useState<string[] | null>(null)
  const [shipTarget, setShipTarget] = useState<OrderRow | null>(null)
  const hasDelivery = orders.some((o) => o.fulfillmentMethod === 'delivery')
  const hasPickup = orders.some((o) => o.fulfillmentMethod === 'pickup')

  const counts = useMemo(() => {
    const result: Record<Filter, number> = {
      all: orders.length,
      pending: 0,
      confirmed: 0,
      ready: 0,
      collected: 0,
      shipped: 0,
      delivered: 0,
      cancelled: 0,
    }
    for (const order of orders) result[order.status] += 1
    return result
  }, [orders])

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    return orders.filter((order) => {
      if (filter !== 'all' && order.status !== filter) return false
      if (!q) return true
      return (
        order.orderNumber.toLowerCase().includes(q) ||
        order.runnerName.toLowerCase().includes(q) ||
        (order.bibNumber ?? '').toLowerCase().includes(q)
      )
    })
  }, [orders, filter, query])

  const selectedOrders = orders.filter((o) => selected.has(o.id))
  const selectedReadyable = selectedOrders
    .filter((o) => o.status === 'confirmed' && o.fulfillmentMethod === 'pickup')
    .map((o) => o.id)
  const selectedCollectable = selectedOrders.filter((o) => o.status === 'ready').map((o) => o.id)
  const selectedDeliverable = selectedOrders.filter((o) => o.status === 'shipped').map((o) => o.id)
  const allVisibleSelected = visible.length > 0 && visible.every((o) => selected.has(o.id))

  const toggle = (id: string) =>
    setSelected((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  const toggleAllVisible = () =>
    setSelected((current) => {
      const next = new Set(current)
      if (allVisibleSelected) visible.forEach((o) => next.delete(o.id))
      else visible.forEach((o) => next.add(o.id))
      return next
    })

  const applyStatus = (orderIds: string[], status: MerchOrderStatus) => {
    startTransition(async () => {
      const result = await updateMerchOrderStatus(orderIds, status)
      setCancelTarget(null)
      if (!result.ok) {
        toast.error(result.error)
        return
      }
      const { updated, skipped } = result.data
      const label = MERCH_ORDER_STATUS_META[status].label.toLowerCase()
      toast.success(
        `${updated} order${updated !== 1 ? 's' : ''} marked ${label}` +
          (skipped > 0 ? ` · ${skipped} skipped (status changed)` : '')
      )
      setSelected(new Set())
      router.refresh()
    })
  }

  const requestStatus = (orderIds: string[], status: MerchOrderStatus) => {
    if (status === 'cancelled') setCancelTarget(orderIds)
    else applyStatus(orderIds, status)
  }

  const renderRowActions = (order: OrderRow) => {
    const transitions = transitionsFor(order)
    const isDelivery = order.fulfillmentMethod === 'delivery'
    const canShip = isDelivery && (order.status === 'confirmed' || order.status === 'shipped')
    if (transitions.length === 0 && !canShip) return null

    return (
      <div className="flex items-center justify-end gap-1">
        {/* Quick button only for forward moves; undos stay in the menu */}
        {!isDelivery && order.status === 'confirmed' && (
          <Button size="sm" variant="secondary" onClick={() => requestStatus([order.id], 'ready')} disabled={isPending}>
            Ready
          </Button>
        )}
        {!isDelivery && order.status === 'ready' && (
          <Button size="sm" variant="secondary" onClick={() => requestStatus([order.id], 'collected')} disabled={isPending}>
            Collected
          </Button>
        )}
        {isDelivery && order.status === 'confirmed' && (
          <Button size="sm" variant="secondary" onClick={() => setShipTarget(order)} disabled={isPending}>
            Ship
          </Button>
        )}
        {isDelivery && order.status === 'shipped' && (
          <Button size="sm" variant="secondary" onClick={() => requestStatus([order.id], 'delivered')} disabled={isPending}>
            Delivered
          </Button>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="icon-sm" variant="ghost" aria-label={`Actions for ${order.orderNumber}`} disabled={isPending}>
              <MoreHorizontal />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {canShip && (
              <DropdownMenuItem onSelect={() => setShipTarget(order)}>
                {order.status === 'shipped' ? 'Edit courier / tracking' : 'Mark shipped…'}
              </DropdownMenuItem>
            )}
            {transitions.map((status) => (
              <DropdownMenuItem
                key={status}
                onSelect={() => requestStatus([order.id], status)}
                className={status === 'cancelled' ? 'text-destructive focus:text-destructive' : undefined}
              >
                {actionLabel(order.status, status)}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    )
  }

  return (
    <div className="@container space-y-4">
      {/* Filters */}
      <div className="flex flex-col gap-3">
        <div className="relative w-full sm:max-w-sm">
          <Search aria-hidden="true" className="absolute top-1/2 left-4 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Order #, runner or BIB"
            className="rounded-full bg-card pl-11"
            aria-label="Search orders"
          />
        </div>
        {/* One scrolling row on phones. The padding keeps the focus ring from being cut off. */}
        <div
          className="scrollbar-none -mx-4 -my-1 flex gap-1.5 overflow-x-auto px-4 py-1 sm:-mx-1 sm:flex-wrap sm:px-1"
          role="tablist"
          aria-label="Filter orders by status"
        >
          {(['all', ...MERCH_ORDER_STATUSES] as Filter[]).map((key) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={filter === key}
              onClick={() => setFilter(key)}
              className="inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1.5 rounded-full bg-card px-4 text-sm font-medium text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 aria-selected:bg-secondary aria-selected:text-secondary-foreground forced-colors:aria-selected:outline-2"
            >
              {key === 'all' ? 'All' : MERCH_ORDER_STATUS_META[key].label}
              <span className="tabular-nums opacity-80">{counts[key]}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Bulk bar */}
      {selected.size > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-3xl bg-secondary px-4 py-3 text-secondary-foreground">
          <span className="mr-auto text-sm font-semibold">{selected.size} selected</span>
          {hasPickup && (
            <>
              <Button
                size="sm"
                onClick={() => requestStatus(selectedReadyable, 'ready')}
                disabled={isPending || selectedReadyable.length === 0}
              >
                {isPending ? <Loader2 className="animate-spin" /> : <PackageCheck aria-hidden="true" />}
                Mark ready ({selectedReadyable.length})
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => requestStatus(selectedCollectable, 'collected')}
                disabled={isPending || selectedCollectable.length === 0}
              >
                <CheckCheck aria-hidden="true" />
                Mark collected ({selectedCollectable.length})
              </Button>
            </>
          )}
          {hasDelivery && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => requestStatus(selectedDeliverable, 'delivered')}
              disabled={isPending || selectedDeliverable.length === 0}
            >
              <Truck aria-hidden="true" />
              Mark delivered ({selectedDeliverable.length})
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())} disabled={isPending}>
            Clear
          </Button>
        </div>
      )}

      {visible.length === 0 ? (
        <EmptyState icon={ReceiptText} title={orders.length === 0 ? 'No orders yet' : 'No matching orders'}>
          {orders.length === 0 ? 'Orders show up here when runners buy your merch.' : 'Try another status or search.'}
        </EmptyState>
      ) : (
        <>
          {/* Table, when there is room for all its columns (the menu takes some of the screen) */}
          <div className="hidden rounded-3xl bg-card p-2 @4xl:block">
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead className="w-11 p-0">
                    <SelectBox
                      aria-label="Select all visible orders"
                      checked={allVisibleSelected}
                      onChange={toggleAllVisible}
                    />
                  </TableHead>
                  <TableHead>Order</TableHead>
                  <TableHead>Runner</TableHead>
                  <TableHead>Fulfilment</TableHead>
                  <TableHead>Items</TableHead>
                  <TableHead className="text-right">Total</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {visible.map((order) => (
                  <TableRow key={order.id} data-state={selected.has(order.id) ? 'selected' : undefined}>
                    <TableCell className="p-0">
                      <SelectBox
                        aria-label={`Select ${order.orderNumber}`}
                        checked={selected.has(order.id)}
                        onChange={() => toggle(order.id)}
                      />
                    </TableCell>
                    <TableCell>
                      <div className="font-mono font-medium">{order.orderNumber}</div>
                      <div className="text-[13px] text-muted-foreground">{formatDate(order.createdAt)}</div>
                    </TableCell>
                    <TableCell className="whitespace-normal">
                      <div className="font-medium wrap-break-word">{order.runnerName}</div>
                      {order.bibNumber && <div className="text-[13px] text-muted-foreground">BIB {order.bibNumber}</div>}
                    </TableCell>
                    <TableCell className="min-w-[180px] text-[13px] whitespace-normal">
                      <FulfilmentDetails order={order} />
                    </TableCell>
                    <TableCell className="min-w-[130px] text-[13px] whitespace-normal">
                      {order.items.map((item, i) => (
                        <div key={i}>
                          {item.quantity}× {item.label}
                        </div>
                      ))}
                    </TableCell>
                    <TableCell className="text-right font-medium tabular-nums">{formatRM(order.total)}</TableCell>
                    <TableCell>
                      <StatusBadge status={order.status} />
                    </TableCell>
                    <TableCell>
                      {renderRowActions(order)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>

          {/* Cards, everywhere narrower */}
          <div className="flex flex-col gap-3 @4xl:hidden">
            <label className="flex min-h-11 w-fit cursor-pointer items-center gap-3 pl-5 text-sm text-muted-foreground">
              <input
                type="checkbox"
                checked={allVisibleSelected}
                onChange={toggleAllVisible}
                className="size-[18px] cursor-pointer accent-primary"
              />
              Select all shown
            </label>
            <div className="grid items-start gap-3 @2xl:grid-cols-2">
              {visible.map((order) => (
                <article
                  key={order.id}
                  className={cn(
                    'min-w-0 rounded-3xl bg-card pt-2 pr-4 pb-4 pl-2',
                    selected.has(order.id) && 'ring-2 ring-primary'
                  )}
                >
                  <div className="flex items-center gap-1">
                    <SelectBox
                      aria-label={`Select ${order.orderNumber}`}
                      checked={selected.has(order.id)}
                      onChange={() => toggle(order.id)}
                    />
                    <span className="min-w-0 flex-1 truncate font-mono font-medium">{order.orderNumber}</span>
                    <StatusBadge status={order.status} />
                  </div>
                  <div className="flex flex-col gap-2 pl-3 text-sm">
                    <div>
                      <p className="font-semibold wrap-break-word">
                        {order.runnerName}
                        {order.bibNumber && <span className="font-normal text-muted-foreground"> · BIB {order.bibNumber}</span>}
                      </p>
                      <p className="text-[13px] text-muted-foreground">{formatDate(order.createdAt)}</p>
                    </div>
                    <p>{order.items.map((item) => `${item.quantity}× ${item.label}`).join(', ')}</p>
                    <div className="text-[13px]">
                      <FulfilmentDetails order={order} />
                    </div>
                    <div className="flex min-h-10 items-center justify-between gap-3">
                      <span className="text-[17px] font-semibold tabular-nums">{formatRM(order.total)}</span>
                      {renderRowActions(order)}
                    </div>
                  </div>
                </article>
              ))}
            </div>
          </div>
        </>
      )}

      <ShipOrderDialog order={shipTarget} onClose={() => setShipTarget(null)} />

      <AlertDialog open={cancelTarget !== null} onOpenChange={(open) => !open && setCancelTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Cancel {cancelTarget?.length === 1 ? 'this order' : `${cancelTarget?.length} orders`}?</AlertDialogTitle>
            <AlertDialogDescription>
              Paid items go back into stock. Refunds are not issued automatically. Contact Pelikat admin to
              refund the runner. Orders already in a payout batch can only be cancelled by Pelikat admin.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isPending}>Keep order</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault()
                if (cancelTarget) applyStatus(cancelTarget, 'cancelled')
              }}
              disabled={isPending}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {isPending && <Loader2 className="animate-spin" />}
              Cancel order
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

function FulfilmentDetails({ order }: { order: OrderRow }) {
  const isPickup = order.fulfillmentMethod === 'pickup'
  const Icon = isPickup ? MapPin : Truck
  const address = isPickup ? null : order.shippingAddress
  return (
    <div className="flex min-w-0 gap-1.5 text-muted-foreground">
      <Icon aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
      <div className="min-w-0 wrap-break-word">
        <p className="text-foreground">
          {isPickup ? 'Pickup at REPC' : `Delivery${order.deliveryFee > 0 ? ` · ${formatRM(order.deliveryFee)}` : ''}`}
        </p>
        {address && (
          <p>
            {address.recipient_name} · {address.phone}
            <br />
            {formatShippingAddress(address).join(', ')}
          </p>
        )}
        {!isPickup && order.courierName && (
          <p>
            {order.courierName}
            {order.trackingNumber ? ` · ${order.trackingNumber}` : ''}
          </p>
        )}
        {order.eventName && <p>{order.eventName}</p>}
      </div>
    </div>
  )
}

function ShipOrderDialog({ order, onClose }: { order: OrderRow | null; onClose: () => void }) {
  return (
    <Dialog open={order !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-[440px]">
        {order && <ShipOrderForm key={order.id} order={order} onClose={onClose} />}
      </DialogContent>
    </Dialog>
  )
}

function ShipOrderForm({ order, onClose }: { order: OrderRow; onClose: () => void }) {
  const router = useRouter()
  const [isPending, startTransition] = useTransition()
  const [error, setError] = useState<string | null>(null)
  const editing = order.status === 'shipped'

  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    setError(null)
    startTransition(async () => {
      const result = await shipMerchOrder({
        orderId: order.id,
        courierName: String(form.get('courier') ?? ''),
        trackingNumber: String(form.get('tracking') ?? ''),
      })
      if (!result.ok) {
        setError(result.error)
        return
      }
      toast.success(editing ? `${order.orderNumber} updated` : `${order.orderNumber} marked shipped`)
      onClose()
      router.refresh()
    })
  }

  return (
    <form onSubmit={submit} className="grid gap-4">
      <DialogHeader>
        <DialogTitle>{editing ? 'Edit shipping details' : `Ship ${order.orderNumber}`}</DialogTitle>
        <DialogDescription>The runner sees the courier and tracking number on their order.</DialogDescription>
      </DialogHeader>
      {order.shippingAddress && (
        <div className="rounded-2xl bg-muted p-4 text-sm text-muted-foreground">
          <div className="font-medium text-foreground">{order.shippingAddress.recipient_name}</div>
          <div>{order.shippingAddress.phone}</div>
          {formatShippingAddress(order.shippingAddress).map((line) => (
            <div key={line}>{line}</div>
          ))}
        </div>
      )}
      <div className="grid gap-1.5">
        <Label htmlFor="ship-courier">Courier *</Label>
        <Input
          id="ship-courier"
          name="courier"
          defaultValue={order.courierName ?? ''}
          placeholder="e.g. J&T Express, Pos Laju"
          maxLength={60}
          required
          disabled={isPending}
        />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="ship-tracking">Tracking number</Label>
        <Input
          id="ship-tracking"
          name="tracking"
          defaultValue={order.trackingNumber ?? ''}
          maxLength={60}
          disabled={isPending}
        />
      </div>
      {error && <p role="alert" className="rounded-2xl bg-destructive/10 px-4 py-3 text-sm text-destructive">{error}</p>}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose} disabled={isPending}>
          Cancel
        </Button>
        <Button type="submit" disabled={isPending}>
          {isPending && <Loader2 className="animate-spin" />}
          {editing ? 'Save' : 'Mark shipped'}
        </Button>
      </DialogFooter>
    </form>
  )
}
