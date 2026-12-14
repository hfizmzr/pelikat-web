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

export type MarketplaceFilters = {
  organizer?: string
  event?: string
  fulfillment?: 'pickup' | 'delivery'
}

export type MarketplaceData = {
  products: StoreProduct[]
  sellers: { id: string; name: string }[]
  events: { id: string; name: string; event_date: string }[]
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

  const [{ data }, { sellers, sellerNames }] = await Promise.all([query, getSellerNames(supabase)])
  const products = normalizeProducts(data)

  const events = new Map<string, { id: string; name: string; event_date: string }>()
  for (const p of products) {
    if (p.events) events.set(p.events.id, { id: p.events.id, name: p.events.name, event_date: p.events.event_date })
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
