import type { SupabaseClient } from '@supabase/supabase-js'
import type { OrderRow } from '@/components/merch/order-table'
import { getSafeRunnerProfiles } from '@/lib/runner-profiles-safe'
import {
  MERCH_SOLD_STATUSES,
  compareVariants,
  variantLabel,
  type MerchOrder,
  type MerchProduct,
  type MerchProductSales,
} from '@/lib/merch'

export type MerchEventOption = {
  id: string
  name: string
  event_date: string
  status: string | null
}

export async function getOrganizerMerchEvents(supabase: SupabaseClient, organizerId: string) {
  const { data } = await supabase
    .from('events')
    .select('id, name, event_date, status')
    .eq('organizer_id', organizerId)
    .order('event_date', { ascending: false })

  return (data ?? []) as MerchEventOption[]
}

/** Which slice of the organizer's merch the hub shows (098). */
export type MerchScope = { kind: 'all' } | { kind: 'store' } | { kind: 'event'; event: MerchEventOption }

export const MERCH_SCOPE_ALL = 'all'
export const MERCH_SCOPE_STORE = 'store'

// Merch is no longer tied to an event (098): default to every product.
export function pickMerchScope(events: MerchEventOption[], requested?: string): MerchScope {
  if (requested === MERCH_SCOPE_STORE) return { kind: 'store' }
  const event = requested ? events.find((e) => e.id === requested) : undefined
  return event ? { kind: 'event', event } : { kind: 'all' }
}

export function merchScopeValue(scope: MerchScope) {
  return scope.kind === 'event' ? scope.event.id : scope.kind
}

export async function getMerchHubData(supabase: SupabaseClient, organizerId: string, scope: MerchScope) {
  let productsQuery = supabase
    .from('merch_products')
    .select(
      'id, event_id, name, description, price, is_active, image_path, low_stock_threshold, platform_fee_pct, order_deadline, fulfillment_mode, delivery_fee, delivery_notes, merch_variants(id, size, color, stock)'
    )
    .eq('organizer_id', organizerId)
  let ordersQuery = supabase
    .from('merch_orders')
    .select(
      'id, order_number, status, total_amount, created_at, ready_at, collected_at, event_id, checkout_id, fulfillment_method, shipping_address, delivery_fee, courier_name, tracking_number, shipped_at, delivered_at, runner_id, events:event_id(name), merch_order_items(quantity, unit_price, merch_variants(size, color, merch_products(name)))'
    )
    .eq('organizer_id', organizerId)
  let salesQuery = supabase
    .from('merch_product_sales')
    .select('product_id, name, items_sold, revenue')
    .eq('organizer_id', organizerId)

  if (scope.kind === 'event') {
    productsQuery = productsQuery.eq('event_id', scope.event.id)
    ordersQuery = ordersQuery.eq('event_id', scope.event.id)
    salesQuery = salesQuery.eq('event_id', scope.event.id)
  } else if (scope.kind === 'store') {
    productsQuery = productsQuery.is('event_id', null)
    ordersQuery = ordersQuery.is('event_id', null)
    salesQuery = salesQuery.is('event_id', null)
  }

  const [productsRes, ordersRes, salesRes] = await Promise.all([
    productsQuery.order('created_at', { ascending: true }),
    ordersQuery.order('created_at', { ascending: false }),
    salesQuery,
  ])

  const products = ((productsRes.data ?? []) as unknown as MerchProduct[]).map((p) => ({
    ...p,
    price: Number(p.price),
    delivery_fee: Number(p.delivery_fee ?? 0),
    merch_variants: [...(p.merch_variants ?? [])].sort(compareVariants),
  }))

  const rawOrders = (ordersRes.data ?? []) as unknown as MerchOrder[]
  const runnerIds = [...new Set(rawOrders.map((o) => o.runner_id).filter((id): id is string => !!id))]
  const eventIds = [...new Set(rawOrders.map((o) => o.event_id).filter((id): id is string => !!id))]

  // BIB numbers for pickup orders: the runner's registration for that event
  const [registrationsRes, profileById] = await Promise.all([
    runnerIds.length > 0 && eventIds.length > 0
      ? supabase
          .from('registrations')
          .select('runner_id, event_id, bib_number')
          .in('runner_id', runnerIds)
          .in('event_id', eventIds)
      : Promise.resolve({ data: [] }),
    // Re-attach runner names via the organizer-safe view (raw
    // runner_profiles rows / embeds are no longer organizer-readable)
    getSafeRunnerProfiles(supabase, runnerIds),
  ])

  const bibByRunnerEvent = new Map(
    ((registrationsRes.data ?? []) as { runner_id: string | null; event_id: string; bib_number: string | null }[]).map(
      (r) => [`${r.runner_id}|${r.event_id}`, r.bib_number]
    )
  )

  const orders: OrderRow[] = rawOrders.map((o) => ({
    id: o.id,
    orderNumber: o.order_number,
    status: o.status,
    total: Number(o.total_amount ?? 0),
    createdAt: o.created_at,
    runnerName: profileById.get(o.runner_id ?? '')?.full_name || 'Unknown runner',
    bibNumber: (o.runner_id && o.event_id && bibByRunnerEvent.get(`${o.runner_id}|${o.event_id}`)) || null,
    eventName: ((o as { events?: { name?: string | null } | { name?: string | null }[] | null }).events
      ? Array.isArray((o as { events?: { name?: string | null }[] }).events)
        ? (o as { events?: { name?: string | null }[] }).events?.[0]?.name ?? null
        : ((o as { events?: { name?: string | null } }).events?.name ?? null)
      : null),
    fulfillmentMethod: o.fulfillment_method ?? 'pickup',
    inCheckout: Boolean(o.checkout_id),
    shippingAddress: o.shipping_address ?? null,
    deliveryFee: Number(o.delivery_fee ?? 0),
    courierName: o.courier_name ?? null,
    trackingNumber: o.tracking_number ?? null,
    items: (o.merch_order_items ?? []).map((item) => ({
      quantity: item.quantity,
      label: item.merch_variants
        ? `${item.merch_variants.merch_products?.name ?? 'Item'} (${variantLabel(item.merch_variants)})`
        : 'Removed item',
    })),
  }))

  const sales = ((salesRes.data ?? []) as MerchProductSales[]).map((s) => ({
    ...s,
    items_sold: Number(s.items_sold),
    revenue: Number(s.revenue),
  }))

  const paidOrders = rawOrders.filter((o) => MERCH_SOLD_STATUSES.includes(o.status)).length
  const pendingOrders = rawOrders.filter((o) => o.status === 'pending').length

  const error = productsRes.error ?? ordersRes.error ?? salesRes.error ?? null

  return { products, orders, sales, paidOrders, pendingOrders, error }
}
