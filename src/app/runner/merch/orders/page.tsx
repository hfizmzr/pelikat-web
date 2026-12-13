import { MapPin, ReceiptText, Truck } from "lucide-react"
import Link from 'next/link'
import type { Metadata } from 'next'
import { createClient } from '@/lib/supabase/server'
import {
  RUNNER_MERCH_ORDER_SELECT,
  formatRM,
  orderItemCount,
  type RunnerMerchOrder,
} from '@/lib/merch'
import { OrderStatusChip, StoreHeader, formatOrderDate } from '@/components/merch/store/store-ui'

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
    <div className="flex flex-col w-full min-h-full bg-background">
      <StoreHeader title="My merch orders" backHref="/runner/merch" />

      <div className="flex flex-col px-5 py-5 gap-3">
        {orders.length === 0 ? (
          <div className="bg-card rounded-2xl border border-border/60 p-8 flex flex-col items-center text-center">
            <div className="w-14 h-14 bg-muted rounded-full flex items-center justify-center mb-3">
              <ReceiptText className="size-[28px] text-muted-foreground" />
            </div>
            <p className="text-[14px] font-medium text-foreground mb-1">No orders yet</p>
            <p className="text-[12px] text-muted-foreground mb-4">Orders you place will show up here with their status.</p>
            <Link href="/runner/merch" className="px-6 py-3 rounded-xl bg-primary text-primary-foreground text-[13px] font-medium">
              Browse merch
            </Link>
          </div>
        ) : (
          <>
            {activeOrders.map((order) => (
              <OrderCard key={order.id} order={order} />
            ))}
            {pastOrders.length > 0 && (
              <>
                <h2 className="text-[11px] font-medium text-muted-foreground mt-2">Past orders</h2>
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
      className="flex flex-col gap-3 p-4 rounded-2xl bg-card border border-border/60 active:scale-[0.98] transition-transform"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex flex-col min-w-0">
          <span className="font-mono text-[14px] font-medium text-foreground">{order.order_number}</span>
          <span className="flex items-center gap-1 text-[11px] text-muted-foreground min-w-0">
            <Method className="size-[12px] shrink-0" />
            <span className="truncate">
              {order.fulfillment_method === 'delivery' ? 'Delivery' : order.events?.name ?? 'Pickup'} ·{' '}
              {formatOrderDate(order.created_at)}
            </span>
          </span>
        </div>
        <OrderStatusChip status={order.status} />
      </div>
      <div className="flex items-end justify-between gap-3">
        <span className="text-[12px] text-muted-foreground line-clamp-1 min-w-0">
          {count} {count === 1 ? 'item' : 'items'}
          {names.length > 0 ? ` · ${names.join(', ')}` : ''}
        </span>
        <span className="font-mono text-[15px] font-medium tabular-nums text-foreground whitespace-nowrap">
          {formatRM(Number(order.total_amount))}
        </span>
      </div>
    </Link>
  )
}
