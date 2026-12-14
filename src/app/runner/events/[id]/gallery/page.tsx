import { ArrowLeft, Camera } from "lucide-react"
import { createClient } from '@/lib/supabase/server'
import { notFound } from 'next/navigation'
import Link from 'next/link'
import type { Metadata } from 'next'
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
    <div className="flex flex-col w-full min-h-full bg-background">
      {/* Sticky Header */}
      <header className="sticky top-0 z-40 bg-background/90 backdrop-blur-xl border-b border-border">
        <div className="flex items-center h-14 px-4 pt-safe">
          <Link href={`/runner/events/${id}`} className="w-10 h-10 flex items-center justify-center rounded-full text-muted-foreground active:bg-card transition-colors -ml-2">
            <ArrowLeft className="size-[24px]" />
          </Link>
          <div className="flex-1 flex flex-col items-center mr-8 truncate">
            <h1 className="text-[16px] font-medium text-foreground leading-tight">
              My photos
            </h1>
            <p className="text-[11px] text-muted-foreground truncate max-w-full">
              {event.name}
            </p>
          </div>
        </div>
      </header>

      <div className="flex flex-col px-5 py-6 gap-4">
        {galleryError && (
          <p className="rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-[13px] text-destructive">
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
            <div className="flex flex-col items-center justify-center py-16 px-4 text-center rounded-2xl bg-card border border-border/40">
              <div className="w-16 h-16 bg-card rounded-full flex items-center justify-center mb-4">
                <Camera className="size-[32px] text-muted-foreground" />
              </div>
              <p className="text-[16px] font-medium text-foreground mb-2">No photos found yet</p>
              <p className="text-[13px] text-muted-foreground">
                Photos are still being matched to bib numbers. Yours appear here once they are found.
              </p>
            </div>
          )
        )}
      </div>
    </div>
  )
}
