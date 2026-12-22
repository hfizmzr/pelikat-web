import type { SupabaseClient } from '@supabase/supabase-js'
import {
  compareVariants,
  type MerchFulfillmentMode,
  type MerchShippingAddress,
  type MerchVariant,
} from '@/lib/merch'

export type StoreProduct = {
  id: string
  name: string
  description: string | null
  price: number
  image_path: string | null
  low_stock_threshold: number
  organizer_id: string
  event_id: string | null
  order_deadline: string
  fulfillment_mode: MerchFulfillmentMode
  delivery_fee: number
  delivery_notes: string | null
  events: { id: string; name: string; event_date: string; location: string | null } | null
  merch_variants: MerchVariant[]
}

type StoreEvent = { id: string; name: string; event_date: string }

export type MarketplaceFilters = {
  organizer?: string
  event?: string
  fulfillment?: 'pickup' | 'delivery'
}

export type MarketplaceData = {
  products: StoreProduct[]
  sellers: { id: string; name: string }[]
  /** Options for the event filter: always includes the event being filtered on. */
  events: StoreEvent[]
  sellerNames: Record<string, string>
}

const STORE_PRODUCT_SELECT =
  'id, name, description, price, image_path, low_stock_threshold, organizer_id, event_id, order_deadline, fulfillment_mode, delivery_fee, delivery_notes, events(id, name, event_date, location), merch_variants(id, size, color, stock)'

// Today's date in Malaysia, as YYYY-MM-DD
export function malaysiaToday() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kuala_Lumpur' }).format(new Date())
}

function normalizeProducts(rows: unknown[] | null): StoreProduct[] {
  return ((rows ?? []) as StoreProduct[]).map((p) => ({
    ...p,
    price: Number(p.price),
    delivery_fee: Number(p.delivery_fee ?? 0),
    merch_variants: [...(p.merch_variants ?? [])].sort(compareVariants),
  }))
}

async function getSellerNames(supabase: SupabaseClient) {
  const { data } = await supabase.rpc('merch_marketplace_sellers')
  const sellers = ((data ?? []) as { organizer_id: string; organizer_name: string }[]).map((s) => ({
    id: s.organizer_id,
    name: s.organizer_name,
  }))
  return { sellers, sellerNames: Object.fromEntries(sellers.map((s) => [s.id, s.name])) }
}

/**
 * Event filter options while one event is selected. The product list then only
 * holds that event's merch (or nothing), so read the options without the event
 * filter, and look the selected event up when it has no open merch at all.
 */
async function getEventOptions(
  supabase: SupabaseClient,
  { event: selectedId, organizer, fulfillment }: MarketplaceFilters & { event: string }
): Promise<StoreEvent[]> {
  let query = supabase
    .from('merch_products')
    .select('events(id, name, event_date)')
    .eq('is_active', true)
    .gt('order_deadline', new Date().toISOString())
  if (organizer) query = query.eq('organizer_id', organizer)
  if (fulfillment) query = query.in('fulfillment_mode', [fulfillment, 'both'])

  const { data } = await query
  const options = ((data ?? []) as unknown as { events: StoreEvent | null }[]).flatMap((row) => row.events ?? [])
  if (options.some((e) => e.id === selectedId)) return options

  const { data: selected } = await supabase
    .from('events')
    .select('id, name, event_date')
    .eq('id', selectedId)
    .maybeSingle()
  return selected ? [...options, selected as StoreEvent] : options
}

/**
 * FR-69 (098): the unified marketplace. Any signed-in runner sees the active
 * products of active organizers (RLS on merch_products); this lists the ones
 * still open for orders, optionally filtered.
 */
export async function getMarketplaceData(
  supabase: SupabaseClient,
  filters: MarketplaceFilters = {}
): Promise<MarketplaceData> {
  let query = supabase
    .from('merch_products')
    .select(STORE_PRODUCT_SELECT)
    .eq('is_active', true)
    .gt('order_deadline', new Date().toISOString())
    .order('order_deadline', { ascending: true })

  if (filters.organizer) query = query.eq('organizer_id', filters.organizer)
  if (filters.event) query = query.eq('event_id', filters.event)
  if (filters.fulfillment) query = query.in('fulfillment_mode', [filters.fulfillment, 'both'])

  const [{ data }, { sellers, sellerNames }, filteredOptions] = await Promise.all([
    query,
    getSellerNames(supabase),
    filters.event ? getEventOptions(supabase, { ...filters, event: filters.event }) : null,
  ])
  const products = normalizeProducts(data)

  const events = new Map<string, StoreEvent>()
  for (const e of filteredOptions ?? products.flatMap((p) => p.events ?? [])) {
    events.set(e.id, { id: e.id, name: e.name, event_date: e.event_date })
  }

  return {
    products,
    sellers,
    events: [...events.values()].sort((a, b) => a.event_date.localeCompare(b.event_date)),
    sellerNames,
  }
}

export type CheckoutData = {
  sellerNames: Record<string, string>
  /** Prefill for the delivery form: the runner's most recent address. */
  lastAddress: MerchShippingAddress | null
}

/** Current state of the products in a cart (open or not; RLS hides inactive ones). */
export async function getCartProducts(supabase: SupabaseClient, productIds: string[]) {
  if (productIds.length === 0) return []
  const { data, error } = await supabase
    .from('merch_products')
    .select(STORE_PRODUCT_SELECT)
    .in('id', productIds)
    .eq('is_active', true)
  if (error) throw new Error(error.message)
  return normalizeProducts(data)
}

export async function getCheckoutData(supabase: SupabaseClient): Promise<CheckoutData> {
  const {
    data: { user },
  } = await supabase.auth.getUser()

  const { data: profile } = user
    ? await supabase.from('runner_profiles').select('id').eq('user_id', user.id).maybeSingle()
    : { data: null }

  const [{ sellerNames }, { data: lastOrder }] = await Promise.all([
    getSellerNames(supabase),
    profile
      ? supabase
          .from('merch_orders')
          .select('shipping_address')
          .eq('runner_id', profile.id)
          .not('shipping_address', 'is', null)
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle()
      : Promise.resolve({ data: null }),
  ])

  return {
    sellerNames,
    lastAddress: ((lastOrder as { shipping_address?: MerchShippingAddress } | null)?.shipping_address ?? null),
  }
}
