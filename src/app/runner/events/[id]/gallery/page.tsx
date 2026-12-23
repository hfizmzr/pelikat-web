import { Camera, CircleAlert } from "lucide-react"
import { createClient } from '@/lib/supabase/server'
import { notFound } from 'next/navigation'
import type { Metadata } from 'next'
import { TopBar } from '@/components/app/top-bar'
import { createSignedPhotoUrlMap, WATERMARKED_PHOTOS_BUCKET } from '@/lib/photo-signed-urls'
import {
  RunnerPhotoGallery,
  type GalleryData,
  type GalleryPhoto,
} from '@/components/events/runner-photo-gallery'

export const metadata: Metadata = {
  title: 'My photos - Pelikat',
  description: 'Race photos from your events',
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

type GalleryRpc = Omit<GalleryData, 'photos'> & {
  photos: (Omit<GalleryPhoto, 'url'> & { watermarked_path: string | null })[]
}

export default async function RunnerGalleryPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ purchase?: string | string[] }>
}) {
  const [{ id }, query, supabase] = await Promise.all([
    params,
    searchParams,
    createClient(),
  ])

  const { data: { user } } = await supabase.auth.getUser()

  const [{ data: profile }, { data: event }] = await Promise.all([
    supabase
      .from('runner_profiles')
      .select('id')
      .eq('user_id', user?.id)
      .single(),
    supabase
      .from('events')
      .select('id, name')
      .eq('id', id)
      .single(),
  ])

  if (!event) {
    notFound()
  }

  const { data: registration } = await supabase
    .from('registrations')
    .select('bib_number')
    .eq('event_id', id)
    .eq('runner_id', profile?.id)
    .single()

  if (!registration) {
    notFound()
  }

  // Track 5 (100): only watermarked copies reach runners. The RPC returns
  // the runner's tagged photos with owner, HD state, prices and credits.
  const { data: galleryData, error: galleryError } = await supabase.rpc('runner_event_gallery', {
    p_event_id: id,
  })
  const gallery = (galleryData ?? null) as GalleryRpc | null
  const rows = gallery?.photos ?? []
  const urlMap = await createSignedPhotoUrlMap(
    supabase,
    rows.map((photo) => photo.watermarked_path),
    3600,
    WATERMARKED_PHOTOS_BUCKET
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

  const rawPurchase = Array.isArray(query.purchase) ? query.purchase[0] : query.purchase
  const returnedPurchaseId = rawPurchase && UUID_RE.test(rawPurchase) ? rawPurchase : null

  return (
    <div className="flex w-full flex-col">
      <TopBar href={`/runner/events/${id}`} title="My photos" backLabel="Back to race details" />

      <div className="flex flex-col gap-4 px-5 pt-1 pb-6">
        <p className="text-[15px] text-muted-foreground">{event.name}</p>
        {galleryError && (
          <p role="alert" className="flex items-center gap-2.5 rounded-xl bg-destructive/10 p-4 text-sm text-destructive">
            <CircleAlert aria-hidden="true" className="size-5 shrink-0" />
            Could not load your photos. Please try again.
          </p>
        )}
        {data.photos.length > 0 || returnedPurchaseId || data.pending_purchase || (data.pending_purchases?.length ?? 0) > 0 ? (
          <RunnerPhotoGallery
            eventId={id}
            bibNumber={registration.bib_number}
            data={data}
            returnedPurchaseId={returnedPurchaseId}
          />
        ) : (
          !galleryError && (
            <div className="flex flex-col items-center rounded-3xl bg-card px-6 py-12 text-center">
              <span className="mb-4 flex size-14 items-center justify-center rounded-2xl bg-secondary text-secondary-foreground">
                <Camera aria-hidden="true" className="size-6" />
              </span>
              <p className="text-lg leading-snug font-semibold">No photos found yet</p>
              <p className="mt-1 text-[15px] text-pretty text-muted-foreground">
                Photos are still being matched to bib numbers. Yours appear here once they are found.
              </p>
            </div>
          )
        )}
      </div>
    </div>
  )
}
