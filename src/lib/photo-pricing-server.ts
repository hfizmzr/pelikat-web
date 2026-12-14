import type { SupabaseClient } from '@supabase/supabase-js'
import type { PhotoSeller } from '@/lib/photos'
import type { PhotoPricingInitial } from '@/components/events/photo-pricing-panel'

/**
 * One pool's HD prices (active bundles only) plus Pelikat's effective
 * percentage on organizer photo sales (event override, else the default).
 * Reads go through the organizer/admin RLS policies of migration 100.
 */
export async function loadPhotoPricing(
  supabase: SupabaseClient,
  eventId: string,
  seller: PhotoSeller
): Promise<{ initial: PhotoPricingInitial; feePct: number; loadError: string | null }> {
  const [pricing, bundles, event, defaultFee] = await Promise.all([
    supabase
      .from('event_photo_pricing')
      .select('single_price')
      .eq('event_id', eventId)
      .eq('seller', seller)
      .maybeSingle(),
    supabase
      .from('event_photo_bundles')
      .select('id, name, photo_count, price')
      .eq('event_id', eventId)
      .eq('seller', seller)
      .eq('is_active', true)
      .order('sort_order', { ascending: true }),
    supabase.from('events').select('photo_fee_pct').eq('id', eventId).maybeSingle(),
    supabase.from('platform_settings').select('value').eq('key', 'default_photo_fee_pct').maybeSingle(),
  ])

  const loadError = pricing.error?.message ?? bundles.error?.message ?? null
  const singlePrice = (pricing.data as { single_price: number | null } | null)?.single_price
  const override = (event.data as { photo_fee_pct: number | null } | null)?.photo_fee_pct
  const fallback = Number((defaultFee.data as { value?: unknown } | null)?.value ?? 5)

  return {
    initial: {
      singlePrice: singlePrice != null ? Number(singlePrice) : null,
      bundles: ((bundles.data ?? []) as PhotoPricingInitial['bundles']).map((b) => ({
        ...b,
        price: Number(b.price),
      })),
    },
    feePct: override != null ? Number(override) : Number.isFinite(fallback) ? fallback : 5,
    loadError,
  }
}
