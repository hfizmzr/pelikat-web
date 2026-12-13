import { ChevronRight, CircleCheck, CircleX, MapPin, Truck } from "lucide-react"
import Link from 'next/link'
import { notFound } from 'next/navigation'
import type { Metadata } from 'next'
import { createClient } from '@/lib/supabase/server'
import {
  MERCH_CANCEL_REASON_LABEL,
  MERCH_PAYMENT_METHOD_LABEL,
  RUNNER_MERCH_CHECKOUT_SELECT,
  RUNNER_MERCH_ORDER_SELECT,
  formatRM,
  orderItemCount,
  type RunnerMerchCheckout,
  type RunnerMerchOrder,
} from '@/lib/merch'
import { Notice, OrderStatusChip, StoreHeader, formatOrderDate } from '@/components/merch/store/store-ui'
import { PendingOrderActions } from '@/components/merch/store/pending-order-actions'

export const metadata: Metadata = {
  title: 'Merch checkout - Pelikat',
  description: 'Your merch checkout and its orders',
}

// FR-72 (098): HitPay returns the runner here. One checkout = one payment,
// split into one order per seller.
export default async function RunnerMerchCheckoutStatusPage({
  params,
}: {
  params: Promise<{ checkoutId: string }>
}) {
  const [{ checkoutId }, supabase] = await Promise.all([params, createClient()])

  // RLS: runners only see their own checkouts and orders
  const [{ data: checkoutRow }, { data: orderRows }, { data: sellers }] = await Promise.all([
    supabase.from('merch_checkouts').select(RUNNER_MERCH_CHECKOUT_SELECT).eq('id', checkoutId).maybeSingle(),
    supabase
      .from('merch_orders')
      .select(RUNNER_MERCH_ORDER_SELECT)
      .eq('checkout_id', checkoutId)
      .order('created_at', { ascending: true }),
    supabase.rpc('merch_marketplace_sellers'),
  ])

  const checkout = checkoutRow as RunnerMerchCheckout | null
  if (!checkout) notFound()

  const orders = (orderRows ?? []) as unknown as RunnerMerchOrder[]
  const sellerNames = new Map(
    ((sellers ?? []) as { organizer_id: string; organizer_name: string }[]).map((s) => [s.organizer_id, s.organizer_name])
  )

  return (
    <div className="flex flex-col w-full min-h-full bg-background">
      <StoreHeader title="Checkout" subtitle={checkout.checkout_number} backHref="/runner/merch/orders" />

      <div className="flex flex-col px-5 py-5 gap-5">
        {checkout.status === 'paid' ? (
          <section className="bg-success/10 border border-success/30 rounded-2xl p-5 flex flex-col items-center text-center gap-2">
            <CircleCheck className="size-[44px] text-success" />
            <h2 className="text-[18px] font-medium text-success">Payment successful</h2>
            <p className="text-[12px] text-success/80">
              {orders.length > 1
                ? `Your ${orders.length} orders are confirmed. Each seller fulfils their own order.`
                : 'Your order is confirmed.'}
            </p>
          </section>
        ) : checkout.status === 'cancelled' ? (
          <section className="bg-card rounded-2xl border border-border/60 p-4 flex items-start gap-3">
            <CircleX className="size-[22px] text-destructive shrink-0" />
            <div className="flex flex-col">
              <span className="text-[14px] font-medium text-foreground">Checkout cancelled</span>
              <span className="text-[12px] text-muted-foreground leading-[18px]">
                {(checkout.cancel_reason && MERCH_CANCEL_REASON_LABEL[checkout.cancel_reason]) ??
                  'This checkout was cancelled.'}
              </span>
            </div>
          </section>
        ) : (
          <section className="bg-card rounded-2xl border border-border/60 p-4 flex flex-col gap-4">
            <div className="flex flex-col">
              <span className="text-[14px] font-medium text-foreground">Awaiting payment</span>
              <span className="text-[12px] text-muted-foreground">
                One payment of {formatRM(Number(checkout.total_amount))} covers{' '}
                {orders.length === 1 ? 'this order' : `all ${orders.length} orders`}.
              </span>
            </div>
            <PendingOrderActions kind="checkout" id={checkout.id} expiresAt={checkout.expires_at} />
          </section>
        )}

        <section className="flex flex-col gap-3">
          <h2 className="text-[11px] font-medium text-muted-foreground px-1">
            {orders.length === 1 ? 'Order' : `${orders.length} orders`}
          </h2>
          {orders.map((order) => {
            const count = orderItemCount(order)
            const Method = order.fulfillment_method === 'delivery' ? Truck : MapPin
            return (
              <Link
                key={order.id}
                href={`/runner/merch/orders/${order.id}`}
                className="flex flex-col gap-2 p-4 rounded-2xl bg-card border border-border/60 active:scale-[0.98] transition-transform"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex flex-col min-w-0">
                    <span className="text-[13px] font-medium text-foreground truncate">
                      {(order.organizer_id && sellerNames.get(order.organizer_id)) || 'Organizer'}
                    </span>
                    <span className="font-mono text-[12px] text-muted-foreground">{order.order_number}</span>
                  </div>
                  <OrderStatusChip status={order.status} />
                </div>
                <div className="flex items-center justify-between gap-3 text-[12px] text-muted-foreground">
                  <span className="flex items-center gap-1 min-w-0">
                    <Method className="size-[13px] shrink-0" />
                    <span className="truncate">
                      {order.fulfillment_method === 'delivery'
                        ? 'Delivered by the organizer'
                        : `Pickup at REPC${order.events ? ` · ${order.events.name}` : ''}`}{' '}
                      · {count} {count === 1 ? 'item' : 'items'}
                    </span>
                  </span>
                  <span className="flex items-center gap-1 font-mono text-[13px] font-medium text-foreground whitespace-nowrap">
                    {formatRM(Number(order.total_amount))}
                    <ChevronRight className="size-[16px] text-muted-foreground" />
                  </span>
                </div>
              </Link>
            )
          })}
        </section>

        <section className="bg-card rounded-2xl border border-border/60 p-4 flex flex-col gap-2 text-[12px]">
          <span className="text-[14px] font-medium text-foreground mb-1">Payment</span>
          <div className="flex justify-between gap-3">
            <span className="text-muted-foreground">Total</span>
            <span className="font-mono text-foreground">{formatRM(Number(checkout.total_amount))}</span>
          </div>
          <div className="flex justify-between gap-3">
            <span className="text-muted-foreground">Method</span>
            <span className="text-foreground">
              {checkout.payment_method ? MERCH_PAYMENT_METHOD_LABEL[checkout.payment_method] : '—'}
            </span>
          </div>
          <div className="flex justify-between gap-3">
            <span className="text-muted-foreground">Placed</span>
            <span className="text-foreground">{formatOrderDate(checkout.created_at)}</span>
          </div>
          {checkout.paid_at && (
            <div className="flex justify-between gap-3">
              <span className="text-muted-foreground">Paid</span>
              <span className="text-foreground">{formatOrderDate(checkout.paid_at)}</span>
            </div>
          )}
          {checkout.payment_ref && (
            <div className="flex justify-between gap-3">
              <span className="text-muted-foreground">Reference</span>
              <span className="font-mono text-foreground truncate">{checkout.payment_ref}</span>
            </div>
          )}
        </section>

        {orders.some((o) => o.fulfillment_method === 'delivery') && checkout.status !== 'cancelled' && (
          <Notice tone="info" icon={Truck}>
            Delivery is handled directly by the organizer. You&apos;ll see the courier and tracking number on the order once
            it ships.
          </Notice>
        )}
      </div>
    </div>
  )
}
