import { ChevronRight, CircleCheck, CircleX, MapPin, Truck } from "lucide-react"
import Link from 'next/link'
import { notFound } from 'next/navigation'
import type { Metadata } from 'next'
import { HeroCard } from '@/components/app/hero-card'
import { TopBar } from '@/components/app/top-bar'
import { Card } from '@/components/ui/card'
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
import { DetailRow } from '@/components/app/detail-row'
import { Notice } from '@/components/app/notice'
import { OrderStatusChip, formatOrderDate } from '@/components/merch/store/store-ui'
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
    <div className="flex w-full flex-col pb-6">
      <TopBar
        title="Checkout"
        description={checkout.checkout_number}
        href="/runner/merch/orders"
        backLabel="Back to my orders"
      />

      <div className="flex flex-col gap-4 px-5 pt-3">
        {checkout.status === 'paid' ? (
          <HeroCard aria-labelledby="payment-successful" className="text-center">
            <CircleCheck aria-hidden="true" className="mx-auto size-11" />
            <h2 id="payment-successful" className="mt-2 text-[22px] leading-tight font-semibold">Payment successful</h2>
            <p className="mt-1 text-[15px] text-pretty">
              {orders.length > 1
                ? `Your ${orders.length} orders are confirmed. Each seller fulfils their own order.`
                : 'Your order is confirmed.'}
            </p>
          </HeroCard>
        ) : checkout.status === 'cancelled' ? (
          <Card className="flex-row items-start gap-3.5 p-5">
            <span className="flex size-11 shrink-0 items-center justify-center rounded-[14px] bg-destructive/10 text-destructive">
              <CircleX aria-hidden="true" className="size-5" />
            </span>
            <div className="min-w-0">
              <h2 className="font-semibold">Checkout cancelled</h2>
              <p className="text-sm text-pretty text-muted-foreground">
                {(checkout.cancel_reason && MERCH_CANCEL_REASON_LABEL[checkout.cancel_reason]) ??
                  'This checkout was cancelled.'}
              </p>
            </div>
          </Card>
        ) : (
          <Card className="gap-4 p-5">
            <div>
              <h2 className="font-semibold">Awaiting payment</h2>
              <p className="text-sm text-muted-foreground">
                One payment of {formatRM(Number(checkout.total_amount))} covers{' '}
                {orders.length === 1 ? 'this order' : `all ${orders.length} orders`}.
              </p>
            </div>
            <PendingOrderActions kind="checkout" id={checkout.id} expiresAt={checkout.expires_at} />
          </Card>
        )}

        <section className="flex flex-col gap-3">
          <h2 className="mt-1 text-lg leading-snug font-semibold">
            {orders.length === 1 ? 'Order' : `${orders.length} orders`}
          </h2>
          {orders.map((order) => {
            const count = orderItemCount(order)
            const Method = order.fulfillment_method === 'delivery' ? Truck : MapPin
            return (
              <Link
                key={order.id}
                href={`/runner/merch/orders/${order.id}`}
                className="flex flex-col gap-3 rounded-3xl bg-card p-5 outline-none transition-transform focus-visible:ring-[3px] focus-visible:ring-ring/50 active:scale-[0.98]"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-semibold wrap-break-word">
                      {(order.organizer_id && sellerNames.get(order.organizer_id)) || 'Organizer'}
                    </p>
                    <p className="font-mono text-sm text-muted-foreground">{order.order_number}</p>
                  </div>
                  <OrderStatusChip status={order.status} />
                </div>
                <div className="flex items-end justify-between gap-3">
                  <p className="flex min-w-0 items-start gap-1.5 text-[13px] text-muted-foreground">
                    <Method aria-hidden="true" className="mt-[3px] size-3.5 shrink-0" />
                    <span className="min-w-0 wrap-break-word">
                      {order.fulfillment_method === 'delivery'
                        ? 'Delivered by the organizer'
                        : `Pickup at REPC${order.events ? ` · ${order.events.name}` : ''}`}{' '}
                      · {count} {count === 1 ? 'item' : 'items'}
                    </span>
                  </p>
                  <span className="flex items-center gap-1 text-[17px] font-semibold whitespace-nowrap tabular-nums">
                    {formatRM(Number(order.total_amount))}
                    <ChevronRight aria-hidden="true" className="size-[18px] text-muted-foreground" />
                  </span>
                </div>
              </Link>
            )
          })}
        </section>

        <Card className="gap-3 p-5 text-sm">
          <h2 className="text-base font-semibold">Payment</h2>
          <dl className="flex flex-col gap-2">
            <DetailRow label="Total">
              <span className="font-semibold tabular-nums">{formatRM(Number(checkout.total_amount))}</span>
            </DetailRow>
            <DetailRow label="Method">
              {checkout.payment_method ? MERCH_PAYMENT_METHOD_LABEL[checkout.payment_method] : '—'}
            </DetailRow>
            <DetailRow label="Placed">{formatOrderDate(checkout.created_at)}</DetailRow>
            {checkout.paid_at && <DetailRow label="Paid">{formatOrderDate(checkout.paid_at)}</DetailRow>}
            {checkout.payment_ref && (
              <DetailRow label="Reference">
                <span className="font-mono select-all">{checkout.payment_ref}</span>
              </DetailRow>
            )}
          </dl>
        </Card>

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
