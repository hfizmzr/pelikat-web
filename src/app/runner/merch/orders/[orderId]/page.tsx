import { Check, CircleCheck, QrCode, Truck } from "lucide-react"
import Link from 'next/link'
import { notFound } from 'next/navigation'
import type { Metadata } from 'next'
import { HeroCard } from '@/components/app/hero-card'
import { TopBar } from '@/components/app/top-bar'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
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
import { DetailRow } from '@/components/app/detail-row'
import { Notice } from '@/components/app/notice'
import { OrderStatusChip, formatOrderDate } from '@/components/merch/store/store-ui'
import { cn } from '@/lib/utils'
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
    <div className="flex w-full flex-col pb-6">
      <TopBar
        title="Order details"
        description={isDelivery ? 'Delivery' : order.events?.name}
        href={backHref}
      />

      <div className="flex flex-col gap-4 px-5 pt-3">
        {/* FR-72: confirmation with the order number */}
        {justPaid ? (
          <HeroCard aria-labelledby="payment-successful" className="text-center">
            <CircleCheck aria-hidden="true" className="mx-auto size-11" />
            <h2 id="payment-successful" className="mt-2 text-[22px] leading-tight font-semibold">Payment successful</h2>
            <p className="mt-1 text-[15px]">Your order is confirmed. Keep this order number:</p>
            <p className="mt-3 inline-block rounded-2xl bg-card px-4 py-2 font-mono text-[22px] font-semibold text-card-foreground select-all">
              {order.order_number}
            </p>
          </HeroCard>
        ) : (
          <Card className="gap-1 p-5">
            <div className="flex items-center justify-between gap-3">
              <p className="text-[13px] text-muted-foreground">Order number</p>
              <OrderStatusChip status={order.status} />
            </div>
            <p className="font-mono text-xl font-semibold select-all">{order.order_number}</p>
            <p className="text-[13px] text-muted-foreground">Placed {formatOrderDate(order.created_at)}</p>
          </Card>
        )}

        {/* FR-73: status */}
        <Card className="gap-5 p-5">
          <div className="flex items-start gap-3.5">
            <span className="flex size-11 shrink-0 items-center justify-center rounded-[14px] bg-secondary text-secondary-foreground">
              <meta.icon aria-hidden="true" className="size-5" />
            </span>
            <div className="min-w-0">
              <h2 className="font-semibold">{meta.label}</h2>
              <p className="text-sm text-pretty text-muted-foreground">
                {order.status === 'cancelled' && order.cancel_reason
                  ? MERCH_CANCEL_REASON_LABEL[order.cancel_reason] ?? meta.description
                  : meta.description}
              </p>
            </div>
          </div>

          {order.status !== 'cancelled' && (
            <ol className="flex flex-col">
              {timeline.map((step, i) => {
                const done = i <= reached
                const at = step.at(order)
                return (
                  <li key={step.status} className="group flex gap-3.5">
                    <div className="flex w-11 flex-col items-center">
                      <span
                        className={cn(
                          'flex size-6 items-center justify-center rounded-full border-2',
                          done ? 'border-primary bg-primary text-primary-foreground' : 'border-input'
                        )}
                      >
                        {done && <Check aria-hidden="true" className="size-3.5" strokeWidth={3} />}
                      </span>
                      {i < timeline.length - 1 && (
                        <span className={cn('min-h-5 w-0.5 flex-1', i < reached ? 'bg-primary' : 'bg-border')} />
                      )}
                    </div>
                    <div className="pb-4 group-last:pb-0">
                      <p className={done ? 'font-medium' : 'text-muted-foreground'}>
                        {step.label}
                        <span className="sr-only">{done ? ' (done)' : ' (not yet)'}</span>
                      </p>
                      {done && at && <p className="text-[13px] text-muted-foreground">{formatOrderDate(at)}</p>}
                    </div>
                  </li>
                )
              })}
            </ol>
          )}

          {order.status === 'pending' &&
            (order.checkout_id ? (
              <Button asChild size="lg" className="w-full">
                <Link href={`/runner/merch/checkouts/${order.checkout_id}`}>Go to checkout to pay</Link>
              </Button>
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
        </Card>

        {/* Delivery */}
        {isDelivery && (
          <Card className="gap-3 p-5 text-sm">
            <h2 className="text-base font-semibold">Delivery</h2>
            {order.shipping_address && (
              <address className="flex flex-col not-italic wrap-break-word text-muted-foreground">
                <span className="font-medium text-foreground">{order.shipping_address.recipient_name}</span>
                <span>{order.shipping_address.phone}</span>
                {formatShippingAddress(order.shipping_address).map((line) => (
                  <span key={line}>{line}</span>
                ))}
              </address>
            )}
            {order.courier_name && (
              <dl className="flex flex-col gap-2 border-t border-border pt-3">
                <DetailRow label="Courier">{order.courier_name}</DetailRow>
                {order.tracking_number && (
                  <DetailRow label="Tracking number">
                    <span className="font-mono select-all">{order.tracking_number}</span>
                  </DetailRow>
                )}
              </dl>
            )}
          </Card>
        )}

        {/* Items */}
        <Card className="gap-0 p-5">
          <h2 className="font-semibold">Items</h2>
          <ul className="divide-y divide-border">
            {order.merch_order_items.map((item) => (
              <li key={item.id} className="flex items-start justify-between gap-3 py-3">
                <div className="min-w-0">
                  <p className="font-medium wrap-break-word">{item.product_name ?? 'Item'}</p>
                  <p className="text-sm text-muted-foreground">
                    {item.variant_label ?? 'One size'} · {item.quantity} × {formatRM(Number(item.unit_price))}
                  </p>
                </div>
                <span className="font-medium whitespace-nowrap tabular-nums">
                  {formatRM(Number(item.unit_price) * item.quantity)}
                </span>
              </li>
            ))}
          </ul>
          <dl className="flex flex-col gap-2 border-t border-border pt-3">
            {isDelivery && (
              <DetailRow label="Delivery">
                <span className="tabular-nums">{deliveryFee > 0 ? formatRM(deliveryFee) : 'Free'}</span>
              </DetailRow>
            )}
            <div className="flex items-baseline justify-between gap-4">
              <dt className="font-semibold">Total</dt>
              <dd className="text-xl font-semibold tracking-tight tabular-nums">{formatRM(Number(order.total_amount))}</dd>
            </div>
          </dl>
        </Card>

        {/* Payment */}
        {order.paid_at && (
          <Card className="gap-3 p-5 text-sm">
            <h2 className="text-base font-semibold">Payment</h2>
            <dl className="flex flex-col gap-2">
              <DetailRow label="Method">
                {order.payment_method ? MERCH_PAYMENT_METHOD_LABEL[order.payment_method] : '—'}
              </DetailRow>
              <DetailRow label="Paid">{formatOrderDate(order.paid_at)}</DetailRow>
              {order.payment_ref && (
                <DetailRow label="Reference">
                  <span className="font-mono select-all">{order.payment_ref}</span>
                </DetailRow>
              )}
            </dl>
          </Card>
        )}

        {justPaid && (
          <Button asChild size="lg" variant="secondary" className="w-full">
            <Link href="/runner/merch/orders">View all my orders</Link>
          </Button>
        )}
      </div>
    </div>
  )
}
