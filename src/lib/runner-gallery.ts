import type { createClient } from '@/lib/supabase/server'
import type { GalleryData, GalleryPhoto } from '@/components/events/runner-photo-gallery'
import { createSignedPhotoUrlMap, WATERMARKED_PHOTOS_BUCKET } from '@/lib/photo-signed-urls'

type GalleryRpc = Omit<GalleryData, 'photos'> & {
  photos: (Omit<GalleryPhoto, 'url'> & { watermarked_path: string | null })[]
}

/**
 * Loads a runner's tagged photos, pricing, bundles, credits, and pending
 * purchases for one event and signs watermarked URLs for display.
 */
export async function loadEventGallery(
  supabase: Awaited<ReturnType<typeof createClient>>,
  eventId: string,
): Promise<{ data: GalleryData; error: unknown }> {
  const { data: galleryData, error } = await supabase.rpc('runner_event_gallery', {
    p_event_id: eventId,
  })
  const gallery = (galleryData ?? null) as GalleryRpc | null
  const rows = gallery?.photos ?? []
  const urlMap = await createSignedPhotoUrlMap(
    supabase,
    rows.map((photo) => photo.watermarked_path),
    3600,
    WATERMARKED_PHOTOS_BUCKET,
  )

  const data: GalleryData = {
    photos: rows.map(({ watermarked_path, ...photo }) => ({
      ...photo,
      url: watermarked_path ? urlMap.get(watermarked_path) ?? null : null,
    })),
    pricing: gallery?.pricing ?? {},
    bundles: gallery?.bundles ?? [],
    credits: gallery?.credits ?? [],
    all_packs: gallery?.all_packs ?? [],
    pending_purchase: gallery?.pending_purchase ?? null,
    pending_purchases: gallery?.pending_purchases ?? [],
  }

  return { data, error }
}
