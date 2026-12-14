import { CircleCheck, CircleCheckBig, CircleX, Hourglass, PackageCheck, Store, Truck, type LucideIcon } from "lucide-react"
export const MERCH_IMAGE_BUCKET = 'merch-images'

export const MERCH_SIZE_PRESETS = ['XS', 'S', 'M', 'L', 'XL', 'XXL'] as const

export const MERCH_ORDER_STATUSES = [
  'pending',
  'confirmed',
  'ready',
  'collected',
  'shipped',
  'delivered',
  'cancelled',
] as const

export type MerchOrderStatus = (typeof MERCH_ORDER_STATUSES)[number]

export const MERCH_ORDER_STATUS_META: Record<
  MerchOrderStatus,
  { label: string; className: string }
> = {
  pending: { label: 'Pending', className: 'text-muted-foreground bg-accent border-border' },
  confirmed: { label: 'Confirmed', className: 'text-primary bg-primary/10 border-primary/20' },
  ready: { label: 'Ready', className: 'text-warning bg-warning/10 border-warning/20' },
  collected: { label: 'Collected', className: 'text-success bg-success/15 border-success/20' },
  shipped: { label: 'Shipped', className: 'text-warning bg-warning/10 border-warning/20' },
  delivered: { label: 'Delivered', className: 'text-success bg-success/15 border-success/20' },
  cancelled: { label: 'Cancelled', className: 'text-destructive bg-destructive/10 border-destructive/20' },
}

// Orders in these states count as sold (matches the merch_product_sales view)
export const MERCH_SOLD_STATUSES: MerchOrderStatus[] = ['confirmed', 'ready', 'collected', 'shipped', 'delivered']

// How a product can be fulfilled, and how a given order is fulfilled (098)
export type MerchFulfillmentMode = 'pickup' | 'delivery' | 'both'
export type MerchFulfillmentMethod = 'pickup' | 'delivery'

export const MERCH_FULFILLMENT_MODE_LABEL: Record<MerchFulfillmentMode, string> = {
  pickup: 'Pickup at REPC',
  delivery: 'Delivery',
  both: 'Pickup or delivery',
}

/**
 * Organizer status changes accepted by merch_update_order_status() (098).
 * `shipped` is not listed: it goes through merch_ship_order(), which records
 * the courier. A pending order that belongs to a runner checkout cannot be
 * cancelled on its own (one payment covers the whole checkout).
 */
export function merchStatusTransitions(order: {
  status: MerchOrderStatus
  fulfillmentMethod: MerchFulfillmentMethod
  inCheckout?: boolean
}): MerchOrderStatus[] {
  const { status, fulfillmentMethod, inCheckout } = order
  if (fulfillmentMethod === 'delivery') {
    switch (status) {
      case 'pending':
        return inCheckout ? [] : ['cancelled']
      case 'confirmed':
        return ['cancelled']
      case 'shipped':
        return ['delivered', 'confirmed']
      default:
        return []
    }
  }
  switch (status) {
    case 'pending':
      return inCheckout ? [] : ['cancelled']
    case 'confirmed':
      return ['ready', 'cancelled']
    case 'ready':
      return ['collected', 'confirmed', 'cancelled']
    case 'collected':
      return ['ready']
    default:
      return []
  }
}

export type MerchVariant = {
  id: string
  size: string | null
  color: string | null
  stock: number
}

export type MerchProduct = {
  id: string
  event_id: string | null
  name: string
  description: string | null
  price: number
  is_active: boolean
  image_path: string | null
  low_stock_threshold: number
  platform_fee_pct?: number | null
  order_deadline: string
  fulfillment_mode: MerchFulfillmentMode
  delivery_fee: number
  delivery_notes: string | null
  merch_variants: MerchVariant[]
}

type MerchOrderItem = {
  quantity: number
  unit_price: number
  merch_variants: {
    size: string | null
    color: string | null
    merch_products: { name: string } | null
  } | null
}

export type MerchOrder = {
  id: string
  order_number: string
  status: MerchOrderStatus
  total_amount: number
  created_at: string
  ready_at: string | null
  collected_at: string | null
  event_id: string | null
  checkout_id: string | null
  fulfillment_method: MerchFulfillmentMethod
  shipping_address: MerchShippingAddress | null
  delivery_fee: number
  courier_name: string | null
  tracking_number: string | null
  shipped_at: string | null
  delivered_at: string | null
  runner_id: string | null
  runner_profiles: { full_name: string | null; phone: string | null } | null
  merch_order_items: MerchOrderItem[]
}

export type MerchProductSales = {
  product_id: string
  name: string
  items_sold: number
  revenue: number
}

export function variantLabel(variant: { size: string | null; color: string | null }) {
  return [variant.size, variant.color].filter(Boolean).join(' / ') || 'One size'
}

export type StockLevel = 'out' | 'low' | 'ok'

export function stockLevel(stock: number, threshold: number): StockLevel {
  if (stock <= 0) return 'out'
  if (stock <= threshold) return 'low'
  return 'ok'
}

export function formatRM(value: number) {
  return `RM ${Number(value).toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

// Canonical sort order for merch variant sizes (superset incl. 2XL).
const MERCH_SIZE_SORT_ORDER = ['XXS', 'XS', 'S', 'M', 'L', 'XL', 'XXL', '2XL', '3XL']

/** Sort merch variants by size order, then size+color text. */
export function compareVariants(
  a: { size: string | null; color: string | null },
  b: { size: string | null; color: string | null }
) {
  const ai = MERCH_SIZE_SORT_ORDER.indexOf((a.size ?? '').toUpperCase())
  const bi = MERCH_SIZE_SORT_ORDER.indexOf((b.size ?? '').toUpperCase())
  if (ai !== bi) return (ai === -1 ? 99 : ai) - (bi === -1 ? 99 : bi)
  return `${a.size ?? ''}${a.color ?? ''}`.localeCompare(`${b.size ?? ''}${b.color ?? ''}`)
}

// ─────────────────────────────────────────────────────────────────────────────
// Order deadlines (Malaysia time, no DST: always UTC+8)
// ─────────────────────────────────────────────────────────────────────────────

export function formatMerchDeadline(iso: string) {
  return new Date(iso).toLocaleString('en-MY', {
    timeZone: 'Asia/Kuala_Lumpur',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
}

export function isMerchDeadlinePassed(iso: string, now: number = Date.now()) {
  return new Date(iso).getTime() <= now
}

/** "YYYY-MM-DDTHH:mm" in Malaysia time, for <input type="datetime-local">. */
export function toMalaysiaDateTimeLocal(iso: string) {
  const malaysia = new Date(new Date(iso).getTime() + 8 * 60 * 60 * 1000)
  return malaysia.toISOString().slice(0, 16)
}

/** Parse a datetime-local value entered in Malaysia time; null if invalid. */
export function fromMalaysiaDateTimeLocal(value: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null
  const date = new Date(`${value}:00+08:00`)
  return Number.isNaN(date.getTime()) ? null : date.toISOString()
}

// ─────────────────────────────────────────────────────────────────────────────
// Delivery addresses (validated again by merch_normalize_shipping_address)
// ─────────────────────────────────────────────────────────────────────────────

export const MALAYSIA_STATES = [
  'Johor',
  'Kedah',
  'Kelantan',
  'Melaka',
  'Negeri Sembilan',
  'Pahang',
  'Perak',
  'Perlis',
  'Pulau Pinang',
  'Sabah',
  'Sarawak',
  'Selangor',
  'Terengganu',
  'WP Kuala Lumpur',
  'WP Labuan',
  'WP Putrajaya',
] as const

export type MerchShippingAddress = {
  recipient_name: string
  phone: string
  line1: string
  line2?: string
  postcode: string
  city: string
  state: string
  country?: 'MY'
}

export function validateShippingAddress(address: Partial<MerchShippingAddress>): string | null {
  const name = address.recipient_name?.trim() ?? ''
  const phone = (address.phone ?? '').replace(/[\s-]/g, '')
  if (!name || name.length > 100) return 'Enter the recipient name.'
  if (!/^\+?[0-9]{9,15}$/.test(phone)) return 'Enter a valid phone number for the courier.'
  if (!address.line1?.trim()) return 'Enter the street address.'
  if (!/^[0-9]{5}$/.test(address.postcode?.trim() ?? '')) return 'Enter a 5-digit postcode.'
  if (!address.city?.trim()) return 'Enter the city.'
  if (!address.state?.trim()) return 'Choose the state.'
  return null
}

export function formatShippingAddress(address: MerchShippingAddress) {
  return [
    address.line1,
    address.line2,
    `${address.postcode} ${address.city}`,
    address.state,
  ].filter((line): line is string => !!line && line.trim().length > 0)
}

export function merchImageUrl(path: string | null) {
  if (!path) return null
  return `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/${MERCH_IMAGE_BUCKET}/${path}`
}

// ─────────────────────────────────────────────────────────────────────────────
// Runner store (FR-69 … FR-73)
// ─────────────────────────────────────────────────────────────────────────────

// Stock is held this long for an unpaid order (matches merch_checkout())
export const MERCH_RESERVATION_MINUTES = 15
export const MERCH_MAX_QTY_PER_ITEM = 10

export type MerchPaymentMethod = 'fpx' | 'card'

export const MERCH_PAYMENT_METHOD_LABEL: Record<MerchPaymentMethod, string> = {
  fpx: 'FPX Online Banking',
  card: 'Credit / Debit Card',
}

// Runner-facing wording for each status (FR-73)
export const MERCH_RUNNER_STATUS_META: Record<
  MerchOrderStatus,
  { label: string; description: string; icon: LucideIcon }
> = {
  pending: {
    label: 'Awaiting payment',
    description: 'Complete payment before your reservation expires.',
    icon: Hourglass,
  },
  confirmed: {
    label: 'Confirmed',
    description: 'Payment received. The organizer is packing your order.',
    icon: CircleCheckBig,
  },
  ready: {
    label: 'Ready to collect',
    description: 'Collect it at REPC — show your Digital BIB QR at the counter.',
    icon: Store,
  },
  collected: {
    label: 'Collected',
    description: 'Picked up at REPC',
    icon: CircleCheck,
  },
  shipped: {
    label: 'Shipped',
    description: 'The organizer has sent your order. Track it with the courier below.',
    icon: Truck,
  },
  delivered: {
    label: 'Delivered',
    description: 'The organizer marked this order as delivered.',
    icon: PackageCheck,
  },
  cancelled: {
    label: 'Cancelled',
    description: 'This order was cancelled.',
    icon: CircleX,
  },
}

export const MERCH_CANCEL_REASON_LABEL: Record<string, string> = {
  expired: 'Payment was not completed within the reservation time.',
  replaced: 'Replaced by a newer checkout.',
  cancelled_by_runner: 'You cancelled this checkout.',
  cancelled_by_organizer: 'Cancelled by the organizer. Contact them about refunds.',
}

export type MerchCartLine = {
  variantId: string
  productId: string
  name: string
  variantLabel: string
  price: number
  imagePath: string | null
  quantity: number
  organizerId: string
  eventId: string | null
  fulfillmentMode: MerchFulfillmentMode
  deliveryFee: number
  orderDeadline: string
  /** Runner's choice; only needed when the product offers both. */
  fulfillment?: MerchFulfillmentMethod
}

/** The method a cart line will use, or null while the runner hasn't chosen. */
export function resolveFulfillment(line: Pick<MerchCartLine, 'fulfillmentMode' | 'fulfillment'>) {
  if (line.fulfillmentMode === 'both') return line.fulfillment ?? null
  return line.fulfillmentMode
}

export type MerchCheckoutGroup<L extends MerchCartLine = MerchCartLine> = {
  key: string
  organizerId: string
  fulfillment: MerchFulfillmentMethod
  /** Pickup orders are collected at this event's REPC. */
  eventId: string | null
  lines: L[]
  subtotal: number
  deliveryFee: number
  total: number
}

/**
 * Split a cart the way merch_checkout() does: one order per organizer +
 * fulfilment (+ event, for pickup). A delivery order pays one flat fee: the
 * highest delivery fee among its items. Lines without a fulfilment choice
 * are left out (the checkout asks for one first).
 */
export function groupCheckoutLines<L extends MerchCartLine>(lines: L[]): MerchCheckoutGroup<L>[] {
  const groups = new Map<string, MerchCheckoutGroup<L>>()
  for (const line of lines) {
    const fulfillment = resolveFulfillment(line)
    if (!fulfillment) continue
    const eventId = fulfillment === 'pickup' ? line.eventId : null
    const key = `${line.organizerId}|${fulfillment}|${eventId ?? ''}`
    const group =
      groups.get(key) ??
      { key, organizerId: line.organizerId, fulfillment, eventId, lines: [], subtotal: 0, deliveryFee: 0, total: 0 }
    group.lines.push(line)
    group.subtotal = roundRM(group.subtotal + line.price * line.quantity)
    if (fulfillment === 'delivery') group.deliveryFee = Math.max(group.deliveryFee, line.deliveryFee)
    group.total = roundRM(group.subtotal + group.deliveryFee)
    groups.set(key, group)
  }
  return [...groups.values()].sort((a, b) => a.key.localeCompare(b.key))
}

function roundRM(value: number) {
  return Math.round(value * 100) / 100
}

type RunnerMerchOrderItem = {
  id: string
  quantity: number
  unit_price: number
  product_name: string | null
  variant_label: string | null
}

export type RunnerMerchOrder = {
  id: string
  order_number: string
  status: MerchOrderStatus
  total_amount: number
  created_at: string
  expires_at: string | null
  paid_at: string | null
  ready_at: string | null
  collected_at: string | null
  cancelled_at: string | null
  cancel_reason: string | null
  payment_method: MerchPaymentMethod | null
  payment_ref: string | null
  event_id: string | null
  organizer_id: string | null
  checkout_id: string | null
  fulfillment_method: MerchFulfillmentMethod
  shipping_address: MerchShippingAddress | null
  delivery_fee: number
  courier_name: string | null
  tracking_number: string | null
  shipped_at: string | null
  delivered_at: string | null
  events: { id: string; name: string; event_date: string; location: string | null } | null
  merch_order_items: RunnerMerchOrderItem[]
}

export const RUNNER_MERCH_ORDER_SELECT =
  'id, order_number, status, total_amount, created_at, expires_at, paid_at, ready_at, collected_at, cancelled_at, cancel_reason, payment_method, payment_ref, event_id, organizer_id, checkout_id, fulfillment_method, shipping_address, delivery_fee, courier_name, tracking_number, shipped_at, delivered_at, events(id, name, event_date, location), merch_order_items(id, quantity, unit_price, product_name, variant_label)'

export type RunnerMerchCheckout = {
  id: string
  checkout_number: string
  status: 'pending' | 'paid' | 'cancelled'
  total_amount: number
  payment_method: MerchPaymentMethod | null
  payment_ref: string | null
  expires_at: string | null
  paid_at: string | null
  cancelled_at: string | null
  cancel_reason: string | null
  created_at: string
}

export const RUNNER_MERCH_CHECKOUT_SELECT =
  'id, checkout_number, status, total_amount, payment_method, payment_ref, expires_at, paid_at, cancelled_at, cancel_reason, created_at'

export function orderItemCount(order: { merch_order_items: { quantity: number }[] }) {
  return order.merch_order_items.reduce((sum, item) => sum + item.quantity, 0)
}
