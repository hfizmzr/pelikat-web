import { MapPin, ReceiptText, Truck } from "lucide-react"
import Link from 'next/link'
import type { Metadata } from 'next'
import { EmptyState } from '@/components/app/empty-state'
import { TopBar } from '@/components/app/top-bar'
import { Button } from '@/components/ui/button'
import { createClient } from '@/lib/supabase/server'
import {
  RUNNER_MERCH_ORDER_SELECT,
  formatRM,
  orderItemCount,
  type RunnerMerchOrder,
} from '@/lib/merch'
import { OrderStatusChip, formatOrderDate } from '@/components/merch/store/store-ui'

export const metadata: Metadata = {
  title: 'My merch orders - Pelikat',
  description: 'Track your merchandise orders',
}

const ACTIVE = ['pending', 'confirmed', 'ready', 'shipped']

// FR-73: order history
export default async function RunnerMerchOrdersPage() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  const { data: profile } = user
    ? await supabase.from('runner_profiles').select('id').eq('user_id', user.id).maybeSingle()
    : { data: null }

  const { data: orderRows } = profile
    ? await supabase
        .from('merch_orders')
        .select(RUNNER_MERCH_ORDER_SELECT)
        .eq('runner_id', profile.id)
        .order('created_at', { ascending: false })
    : { data: null }

  const orders = (orderRows ?? []) as unknown as RunnerMerchOrder[]
  const activeOrders = orders.filter((o) => ACTIVE.includes(o.status))
  const pastOrders = orders.filter((o) => !ACTIVE.includes(o.status))

  return (
    <div className="flex w-full flex-col pb-6">
      <TopBar title="My merch orders" href="/runner/merch" backLabel="Back to the store" />

      <div className="flex flex-col gap-3 px-5 pt-3">
        {orders.length === 0 ? (
          <EmptyState
            icon={ReceiptText}
            title="No orders yet"
            action={
              <Button asChild>
                <Link href="/runner/merch">Browse merch</Link>
              </Button>
            }
          >
            Orders you place will show up here with their status.
          </EmptyState>
        ) : (
          <>
            {activeOrders.map((order) => (
              <OrderCard key={order.id} order={order} />
            ))}
            {pastOrders.length > 0 && (
              <>
                <h2 className="mt-3 text-lg leading-snug font-semibold">Past orders</h2>
                {pastOrders.map((order) => (
                  <OrderCard key={order.id} order={order} />
                ))}
              </>
            )}
          </>
        )}
      </div>
    </div>
  )
}

function OrderCard({ order }: { order: RunnerMerchOrder }) {
  const count = orderItemCount(order)
  const names = order.merch_order_items.map((i) => i.product_name).filter(Boolean)
  const Method = order.fulfillment_method === 'delivery' ? Truck : MapPin
  return (
    <Link
      href={`/runner/merch/orders/${order.id}`}
      className="flex flex-col gap-3 rounded-3xl bg-card p-5 outline-none transition-transform focus-visible:ring-[3px] focus-visible:ring-ring/50 active:scale-[0.98]"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
        <span className="font-mono font-semibold">{order.order_number}</span>
        <OrderStatusChip status={order.status} />
      </div>
      <div className="flex items-end justify-between gap-3">
        <div className="min-w-0">
          <p className="line-clamp-2 text-[15px] wrap-break-word">
            {count} {count === 1 ? 'item' : 'items'}
            {names.length > 0 ? ` · ${names.join(', ')}` : ''}
          </p>
          <p className="mt-0.5 flex items-start gap-1.5 text-[13px] text-muted-foreground">
            <Method aria-hidden="true" className="mt-[3px] size-3.5 shrink-0" />
            <span className="min-w-0 wrap-break-word">
              {order.fulfillment_method === 'delivery' ? 'Delivery' : order.events?.name ?? 'Pickup'} ·{' '}
              {formatOrderDate(order.created_at)}
            </span>
          </p>
        </div>
        <span className="text-[17px] font-semibold whitespace-nowrap tabular-nums">
          {formatRM(Number(order.total_amount))}
        </span>
      </div>
    </Link>
  )
}
