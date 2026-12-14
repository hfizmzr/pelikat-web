'use client'

import { StatusTag, type StatusTone } from '@/components/ui/status-tag'
import { useMemo, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { CheckCheck, Loader2, MapPin, MoreHorizontal, PackageCheck, Search, Truck } from 'lucide-react'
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
  formatRM,
  formatShippingAddress,
  merchStatusTransitions,
  type MerchFulfillmentMethod,
  type MerchOrderStatus,
  type MerchShippingAddress,
} from '@/lib/merch'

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
  const meta = MERCH_ORDER_STATUS_META[status]
  const tone: Record<MerchOrderStatus, StatusTone> = {
    pending: 'neutral',
    confirmed: 'primary',
    ready: 'warning',
    collected: 'success',
    shipped: 'warning',
    delivered: 'success',
    cancelled: 'destructive',
  }
  return <StatusTag tone={tone[status]}>{meta.label}</StatusTag>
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
          <Button size="sm" variant="outline" onClick={() => requestStatus([order.id], 'ready')} disabled={isPending}>
            Ready
          </Button>
        )}
        {!isDelivery && order.status === 'ready' && (
          <Button size="sm" variant="outline" onClick={() => requestStatus([order.id], 'collected')} disabled={isPending}>
            Collected
          </Button>
        )}
        {isDelivery && order.status === 'confirmed' && (
          <Button size="sm" variant="outline" onClick={() => setShipTarget(order)} disabled={isPending}>
            Ship
          </Button>
        )}
        {isDelivery && order.status === 'shipped' && (
          <Button size="sm" variant="outline" onClick={() => requestStatus([order.id], 'delivered')} disabled={isPending}>
            Delivered
          </Button>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="icon-sm" variant="ghost" aria-label={`Actions for ${order.orderNumber}`} disabled={isPending}>
              <MoreHorizontal className="h-4 w-4" />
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
    <div className="space-y-4">
      {/* Filters */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Filter orders by status">
          {(['all', ...MERCH_ORDER_STATUSES] as Filter[]).map((key) => (
            <button
              key={key}
              role="tab"
              aria-selected={filter === key}
              onClick={() => setFilter(key)}
              className={`h-9 px-3 rounded-lg text-[13px] border transition-colors ${
                filter === key
                  ? 'bg-accent text-foreground border-border'
                  : 'bg-card text-muted-foreground border-border hover:text-foreground'
              }`}
            >
              {key === 'all' ? 'All' : MERCH_ORDER_STATUS_META[key].label}
              <span className="ml-1.5 font-mono text-[12px] tabular-nums text-muted-foreground">{counts[key]}</span>
            </button>
          ))}
        </div>
        <div className="relative lg:w-72">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Order #, runner or BIB"
            className="pl-9"
            aria-label="Search orders"
          />
        </div>
      </div>

      {/* Bulk bar */}
      {selected.size > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-primary/30 bg-primary/5 px-3 py-2">
          <span className="text-[13px] text-foreground mr-auto">{selected.size} selected</span>
          {hasPickup && (
            <>
              <Button
                size="sm"
                onClick={() => requestStatus(selectedReadyable, 'ready')}
                disabled={isPending || selectedReadyable.length === 0}
              >
                {isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <PackageCheck className="h-4 w-4" />}
                Mark ready ({selectedReadyable.length})
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => requestStatus(selectedCollectable, 'collected')}
                disabled={isPending || selectedCollectable.length === 0}
              >
                <CheckCheck className="h-4 w-4" />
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
              <Truck className="h-4 w-4" />
              Mark delivered ({selectedDeliverable.length})
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())} disabled={isPending}>
            Clear
          </Button>
        </div>
      )}

      {visible.length === 0 ? (
        <div className="rounded-xl border border-border py-12 text-center text-[13px] text-muted-foreground">
          {orders.length === 0 ? 'No orders yet.' : 'No orders match this filter.'}
        </div>
      ) : (
        <>
          {/* Desktop table */}
          <div className="hidden md:block rounded-xl border border-border overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-10">
                    <input
                      type="checkbox"
                      aria-label="Select all visible orders"
                      checked={allVisibleSelected}
                      onChange={toggleAllVisible}
                      className="h-4 w-4 accent-primary"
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
                    <TableCell>
                      <input
                        type="checkbox"
                        aria-label={`Select ${order.orderNumber}`}
                        checked={selected.has(order.id)}
                        onChange={() => toggle(order.id)}
                        className="h-4 w-4 accent-primary"
                      />
                    </TableCell>
                    <TableCell>
                      <div className="font-mono text-[13px]">{order.orderNumber}</div>
                      <div className="text-[11px] text-muted-foreground">{formatDate(order.createdAt)}</div>
                    </TableCell>
                    <TableCell>
                      <div className="font-medium">{order.runnerName}</div>
                      {order.bibNumber && <div className="text-[11px] text-muted-foreground">BIB {order.bibNumber}</div>}
                    </TableCell>
                    <TableCell className="text-[12px] max-w-[240px]">
                      <FulfilmentDetails order={order} />
                      {order.eventName && (
                        <div className="text-[11px] text-muted-foreground mt-0.5">{order.eventName}</div>
                      )}
                    </TableCell>
                    <TableCell className="text-[12px]">
                      {order.items.map((item, i) => (
                        <div key={i}>
                          {item.quantity}× {item.label}
                        </div>
                      ))}
                    </TableCell>
                    <TableCell className="text-right whitespace-nowrap">{formatRM(order.total)}</TableCell>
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

          {/* Mobile cards */}
          <div className="md:hidden flex flex-col gap-3">
            <label className="flex items-center gap-2 text-[12px] text-muted-foreground px-1">
              <input
                type="checkbox"
                checked={allVisibleSelected}
                onChange={toggleAllVisible}
                className="h-4 w-4 accent-primary"
              />
              Select all shown
            </label>
            {visible.map((order) => (
              <div
                key={order.id}
                className={`rounded-xl border p-4 bg-card ${selected.has(order.id) ? 'border-primary/50' : 'border-border/60'}`}
              >
                <div className="flex items-start gap-3">
                  <input
                    type="checkbox"
                    aria-label={`Select ${order.orderNumber}`}
                    checked={selected.has(order.id)}
                    onChange={() => toggle(order.id)}
                    className="h-5 w-5 mt-0.5 accent-primary"
                  />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[13px] text-foreground">{order.orderNumber}</span>
                      <StatusBadge status={order.status} />
                    </div>
                    <div className="text-[13px] font-medium text-foreground mt-1 truncate">
                      {order.runnerName}
                      {order.bibNumber && <span className="font-normal text-muted-foreground"> · BIB {order.bibNumber}</span>}
                    </div>
                    <div className="text-[12px] text-muted-foreground mt-1">
                      {order.items.map((item) => `${item.quantity}× ${item.label}`).join(', ')}
                    </div>
                    <div className="text-[12px] mt-2">
                      <FulfilmentDetails order={order} />
                      {order.eventName && (
                        <div className="text-[11px] text-muted-foreground mt-0.5">{order.eventName}</div>
                      )}
                    </div>
                    <div className="flex items-center justify-between mt-3">
                      <span className="text-[13px] font-medium text-foreground">{formatRM(order.total)}</span>
                      {renderRowActions(order)}
                    </div>
                  </div>
                </div>
              </div>
            ))}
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
              className="bg-destructive text-white dark:text-background hover:bg-destructive/90"
            >
              {isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Cancel order
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

function FulfilmentDetails({ order }: { order: OrderRow }) {
  if (order.fulfillmentMethod === 'pickup') {
    return (
      <span className="flex items-center gap-1 text-muted-foreground">
        <MapPin className="h-3.5 w-3.5 shrink-0" />
        Pickup at REPC
      </span>
    )
  }
  const address = order.shippingAddress
  return (
    <div className="flex flex-col gap-0.5 min-w-0">
      <span className="flex items-center gap-1 text-foreground">
        <Truck className="h-3.5 w-3.5 shrink-0" />
        Delivery{order.deliveryFee > 0 ? ` · ${formatRM(order.deliveryFee)}` : ''}
      </span>
      {address && (
        <span className="text-muted-foreground break-words">
          {address.recipient_name} · {address.phone}
          <br />
          {formatShippingAddress(address).join(', ')}
        </span>
      )}
      {order.courierName && (
        <span className="text-muted-foreground">
          {order.courierName}
          {order.trackingNumber ? ` · ${order.trackingNumber}` : ''}
        </span>
      )}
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
        <div className="rounded-lg border p-3 text-[12px] text-muted-foreground">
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
      {error && <p className="text-sm text-destructive rounded-md bg-destructive/10 px-3 py-2">{error}</p>}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose} disabled={isPending}>
          Cancel
        </Button>
        <Button type="submit" disabled={isPending}>
          {isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
          {editing ? 'Save' : 'Mark shipped'}
        </Button>
      </DialogFooter>
    </form>
  )
}
