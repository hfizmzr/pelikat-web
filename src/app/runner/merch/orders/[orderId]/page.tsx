import { Check, CircleCheck, QrCode, Truck } from "lucide-react"
import Link from 'next/link'
import { notFound } from 'next/navigation'
import type { Metadata } from 'next'
import { createClient } from '@/lib/supabase/server'
import {
  MERCH_CANCEL_REASON_LABEL,
  MERCH_PAYMENT_METHOD_LABEL,
  MERCH_RUNNER_STATUS_META,
  RUNNER_MERCH_ORDER_SELECT,
  formatRM,
  formatShippingAddress,
  type RunnerMerchOrder,
} from '@/lib/merch'
import { Notice, OrderStatusChip, StoreHeader, formatOrderDate } from '@/components/merch/store/store-ui'
import { PendingOrderActions } from '@/components/merch/store/pending-order-actions'

export const metadata: Metadata = {
  title: 'Merch order - Pelikat',
  description: 'Your merchandise order',
}

type Step = { status: string; label: string; at: (o: RunnerMerchOrder) => string | null }

const PICKUP_TIMELINE: Step[] = [
  { status: 'confirmed', label: 'Paid', at: (o) => o.paid_at },
  { status: 'ready', label: 'Ready to collect at REPC', at: (o) => o.ready_at },
  { status: 'collected', label: 'Collected', at: (o) => o.collected_at },
]

const DELIVERY_TIMELINE: Step[] = [
  { status: 'confirmed', label: 'Paid', at: (o) => o.paid_at },
  { status: 'shipped', label: 'Shipped by the organizer', at: (o) => o.shipped_at },
  { status: 'delivered', label: 'Delivered', at: (o) => o.delivered_at },
]

export default async function RunnerMerchOrderPage({
  params,
  searchParams,
}: {
  params: Promise<{ orderId: string }>
  searchParams: Promise<{ paid?: string }>
}) {
  const [{ orderId }, { paid }, supabase] = await Promise.all([params, searchParams, createClient()])

  // RLS: runners only see their own orders
  const { data } = await supabase
    .from('merch_orders')
    .select(RUNNER_MERCH_ORDER_SELECT)
    .eq('id', orderId)
    .maybeSingle()

  const order = data as RunnerMerchOrder | null
  if (!order) notFound()

  const meta = MERCH_RUNNER_STATUS_META[order.status]
  const justPaid = paid === '1' && order.status === 'confirmed'
  const isDelivery = order.fulfillment_method === 'delivery'
  const timeline = isDelivery ? DELIVERY_TIMELINE : PICKUP_TIMELINE
  const reached = timeline.findIndex((step) => step.status === order.status)
  const deliveryFee = Number(order.delivery_fee ?? 0)
  const backHref = order.checkout_id ? `/runner/merch/checkouts/${order.checkout_id}` : '/runner/merch/orders'
  const { data: myProfile } =
    !isDelivery && order.event_id && (order.status === 'confirmed' || order.status === 'ready')
      ? await supabase.from('runner_profiles').select('id').maybeSingle()
      : { data: null }
  const { data: eventReg } =
    myProfile?.id && order.event_id
      ? await supabase
          .from('registrations')
          .select('id')
          .eq('event_id', order.event_id)
          .eq('runner_id', myProfile.id)
          .neq('status', 'cancelled')
          .limit(1)
          .maybeSingle()
      : { data: null }

  return (
    <div className="flex flex-col w-full min-h-full bg-background">
      <StoreHeader
        title="Order details"
        subtitle={isDelivery ? 'Delivery' : order.events?.name}
        backHref={backHref}
      />

      <div className="flex flex-col px-5 py-5 gap-5">
        {/* FR-72: confirmation with the order number */}
        {justPaid ? (
          <section className="bg-success/10 border border-success/30 rounded-2xl p-5 flex flex-col items-center text-center gap-2">
            <CircleCheck className="size-[44px] text-success" />
            <h2 className="text-[18px] font-medium text-success">Payment successful</h2>
            <p className="text-[12px] text-success/80">Your order is confirmed. Keep this order number:</p>
            <span className="mt-1 px-4 py-2 rounded-xl bg-background/60 font-mono text-[22px] font-medium text-foreground">
              {order.order_number}
            </span>
          </section>
        ) : (
          <section className="bg-card rounded-2xl border border-border/60 p-4 flex items-center justify-between gap-3">
            <div className="flex flex-col">
              <span className="text-[11px] font-medium text-muted-foreground">Order number</span>
              <span className="font-mono text-[18px] font-medium text-foreground">{order.order_number}</span>
              <span className="text-[11px] text-muted-foreground">Placed {formatOrderDate(order.created_at)}</span>
            </div>
            <OrderStatusChip status={order.status} />
          </section>
        )}

        {/* FR-73: status */}
        <section className="bg-card rounded-2xl border border-border/60 p-4 flex flex-col gap-4">
          <div className="flex items-start gap-3">
            <meta.icon className="size-[22px] text-primary" />
            <div className="flex flex-col">
              <span className="text-[14px] font-medium text-foreground">{meta.label}</span>
              <span className="text-[12px] text-muted-foreground leading-[18px]">
                {order.status === 'cancelled' && order.cancel_reason
                  ? MERCH_CANCEL_REASON_LABEL[order.cancel_reason] ?? meta.description
                  : meta.description}
              </span>
            </div>
          </div>

          {order.status !== 'cancelled' && (
            <ol className="flex flex-col">
              {timeline.map((step, i) => {
                const done = i <= reached
                const at = step.at(order)
                return (
                  <li key={step.status} className="flex gap-3">
                    <div className="flex flex-col items-center">
                      <span
                        className={`w-5 h-5 rounded-full flex items-center justify-center border-2 ${
                          done ? 'bg-success border-success' : 'border-border'
                        }`}
                      >
                        {done && <Check className="size-[14px] text-white dark:text-background" />}
                      </span>
                      {i < timeline.length - 1 && (
                        <span className={`w-0.5 flex-1 min-h-5 ${i < reached ? 'bg-success' : 'bg-accent'}`} />
                      )}
                    </div>
                    <div className="flex flex-col pb-4">
                      <span className={`text-[13px] font-medium ${done ? 'text-foreground' : 'text-muted-foreground'}`}>
                        {step.label}
                      </span>
                      {done && at && <span className="text-[11px] text-muted-foreground">{formatOrderDate(at)}</span>}
                    </div>
                  </li>
                )
              })}
            </ol>
          )}

          {order.status === 'pending' &&
            (order.checkout_id ? (
              <Link
                href={`/runner/merch/checkouts/${order.checkout_id}`}
                className="w-full py-3.5 rounded-xl bg-primary text-primary-foreground text-[14px] font-medium text-center"
              >
                Go to checkout to pay
              </Link>
            ) : (
              <PendingOrderActions kind="order" id={order.id} expiresAt={order.expires_at} />
            ))}

          {!isDelivery && order.event_id && (order.status === 'confirmed' || order.status === 'ready') && (
            <Notice tone={order.status === 'ready' ? 'success' : 'info'} icon={QrCode}>
              {eventReg ? (
                <>
                  Collect at REPC{order.events?.location ? ` (${order.events.location})` : ''} — show your{' '}
                  <Link href={`/runner/events/${order.event_id}/bib`} className="font-medium underline underline-offset-2">
                    Digital BIB QR
                  </Link>{' '}
                  and quote <span className="font-mono font-medium">{order.order_number}</span>.
                </>
              ) : (
                <>
                  Collect at REPC{order.events?.location ? ` (${order.events.location})` : ''} — quote order number{' '}
                  <span className="font-mono font-medium">{order.order_number}</span> to event staff for manual
                  collection (no Digital BIB required).
                </>
              )}
            </Notice>
          )}
          {isDelivery && order.status === 'confirmed' && (
            <Notice tone="info" icon={Truck}>
              Delivery is handled directly by the organizer. You&apos;ll see the courier and tracking number here once it
              ships.
            </Notice>
          )}
        </section>

        {/* Delivery */}
        {isDelivery && (
          <section className="bg-card rounded-2xl border border-border/60 p-4 flex flex-col gap-3 text-[12px]">
            <span className="text-[14px] font-medium text-foreground">Delivery</span>
            {order.shipping_address && (
              <div className="flex flex-col gap-0.5">
                <span className="text-foreground font-medium">{order.shipping_address.recipient_name}</span>
                <span className="text-muted-foreground">{order.shipping_address.phone}</span>
                {formatShippingAddress(order.shipping_address).map((line) => (
                  <span key={line} className="text-muted-foreground">
                    {line}
                  </span>
                ))}
              </div>
            )}
            {order.courier_name && (
              <div className="flex flex-col gap-1 border-t border-border/50 pt-3">
                <div className="flex justify-between gap-3">
                  <span className="text-muted-foreground">Courier</span>
                  <span className="text-foreground">{order.courier_name}</span>
                </div>
                {order.tracking_number && (
                  <div className="flex justify-between gap-3">
                    <span className="text-muted-foreground">Tracking number</span>
                    <span className="font-mono text-foreground select-all">{order.tracking_number}</span>
                  </div>
                )}
              </div>
            )}
          </section>
        )}

        {/* Items */}
        <section className="bg-card rounded-2xl border border-border/60 overflow-hidden">
          <div className="px-4 py-3 border-b border-border/60 text-[14px] font-medium text-foreground">Items</div>
          <ul className="divide-y divide-border/50">
            {order.merch_order_items.map((item) => (
              <li key={item.id} className="px-4 py-3 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[13px] font-medium text-foreground truncate">{item.product_name ?? 'Item'}</p>
                  <p className="text-[11px] text-muted-foreground">
                    {item.variant_label ?? 'One size'} · {item.quantity} × {formatRM(Number(item.unit_price))}
                  </p>
                </div>
                <span className="text-[13px] font-mono font-medium text-foreground whitespace-nowrap">
                  {formatRM(Number(item.unit_price) * item.quantity)}
                </span>
              </li>
            ))}
          </ul>
          {isDelivery && (
            <div className="px-4 py-2 border-t border-border/40 flex items-center justify-between text-[12px]">
              <span className="text-muted-foreground">Delivery</span>
              <span className="font-mono text-foreground">{deliveryFee > 0 ? formatRM(deliveryFee) : 'Free'}</span>
            </div>
          )}
          <div className="px-4 py-3 bg-muted/50 border-t border-border/40 flex items-center justify-between">
            <span className="text-[12px] font-medium text-muted-foreground">Total</span>
            <span className="text-[18px] font-mono font-medium tabular-nums text-foreground">{formatRM(Number(order.total_amount))}</span>
          </div>
        </section>

        {/* Payment */}
        {order.paid_at && (
          <section className="bg-card rounded-2xl border border-border/60 p-4 flex flex-col gap-2 text-[12px]">
            <span className="text-[14px] font-medium text-foreground mb-1">Payment</span>
            <div className="flex justify-between gap-3">
              <span className="text-muted-foreground">Method</span>
              <span className="text-foreground">
                {order.payment_method ? MERCH_PAYMENT_METHOD_LABEL[order.payment_method] : '—'}
              </span>
            </div>
            <div className="flex justify-between gap-3">
              <span className="text-muted-foreground">Paid</span>
              <span className="text-foreground">{formatOrderDate(order.paid_at)}</span>
            </div>
            {order.payment_ref && (
              <div className="flex justify-between gap-3">
                <span className="text-muted-foreground">Reference</span>
                <span className="font-mono text-foreground truncate">{order.payment_ref}</span>
              </div>
            )}
          </section>
        )}

        {justPaid && (
          <Link
            href="/runner/merch/orders"
            className="w-full py-3.5 rounded-xl bg-accent text-foreground text-[14px] font-medium text-center"
          >
            View all my orders
          </Link>
        )}
      </div>
    </div>
  )
}
