import { Camera, CircleAlert } from 'lucide-react'
import Link from 'next/link'
import type { Metadata } from 'next'
import { createClient } from '@/lib/supabase/server'
import { PageHeader } from '@/components/app/page-header'
import { EmptyState } from '@/components/app/empty-state'
import { Button } from '@/components/ui/button'
import { PhotosEventFilter } from '@/components/runner/photos-event-filter'
import {
  RunnerPhotoGallery,
  type GalleryData,
  type GalleryPhoto,
} from '@/components/events/runner-photo-gallery'
import { createSignedPhotoUrlMap, WATERMARKED_PHOTOS_BUCKET } from '@/lib/photo-signed-urls'
import { isConfirmedStatus } from '@/lib/registration-status'
import { formatDay } from '@/lib/event-dates'

export const metadata: Metadata = {
  title: 'Find My Photos - Pelikat',
  description: 'Race photos from your registered events',
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

type GalleryRpc = Omit<GalleryData, 'photos'> & {
  photos: (Omit<GalleryPhoto, 'url'> & { watermarked_path: string | null })[]
}

type RegisteredEvent = {
  id: string
  name: string
  event_date: string
  event_type: string | null
  bib_number: string | null
}

type RawRegistration = {
  bib_number: string | null
  payment_status: string | null
  events: {
    id: string
    name: string
    event_date: string
    event_type: string | null
  } | null
}

function hasGalleryContent(data: GalleryData, returnedPurchaseId: string | null): boolean {
  return (
    data.photos.length > 0 ||
    Boolean(returnedPurchaseId) ||
    Boolean(data.pending_purchase) ||
    (data.pending_purchases?.length ?? 0) > 0
  )
}

function matchesPurchase(data: GalleryData, purchaseId: string | null): boolean {
  if (!purchaseId) return false
  if (data.pending_purchase?.id === purchaseId) return true
  return (data.pending_purchases ?? []).some((p) => p.id === purchaseId)
}

async function loadEventGallery(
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

export default async function RunnerPhotosPage({
  searchParams,
}: {
  searchParams: Promise<{ event?: string; purchase?: string | string[] }>
}) {
  const [query, supabase] = await Promise.all([searchParams, createClient()])
  const {
    data: { user },
  } = await supabase.auth.getUser()

  const { data: profile } = await supabase
    .from('runner_profiles')
    .select('id')
    .eq('user_id', user?.id)
    .single()

  const { data: registrations } = await supabase
    .from('registrations')
    .select('bib_number, payment_status, events(id, name, event_date, event_type)')
    .eq('runner_id', profile?.id)

  const seenEventIds = new Set<string>()
  const physicalEvents: RegisteredEvent[] = ((registrations ?? []) as unknown as RawRegistration[])
    .filter((reg) => {
      if (!isConfirmedStatus(reg.payment_status)) return false
      if (!reg.events || reg.events.event_type === 'virtual') return false
      if (seenEventIds.has(reg.events.id)) return false
      seenEventIds.add(reg.events.id)
      return true
    })
    .map((reg) => ({
      id: reg.events!.id,
      name: reg.events!.name,
      event_date: reg.events!.event_date,
      event_type: reg.events!.event_type,
      bib_number: reg.bib_number,
    }))
    .sort((a, b) => b.event_date.localeCompare(a.event_date))

  const rawPurchase = Array.isArray(query.purchase) ? query.purchase[0] : query.purchase
  const returnedPurchaseId = rawPurchase && UUID_RE.test(rawPurchase) ? rawPurchase : null

  const requestedEventId = typeof query.event === 'string' ? query.event : 'all'
  const selectedEvent = physicalEvents.find((event) => event.id === requestedEventId) ?? null
  const selectedEventId = selectedEvent ? selectedEvent.id : 'all'

  if (physicalEvents.length === 0) {
    return (
      <div className="flex w-full flex-col gap-5 px-5 pt-4 pb-6">
        <PageHeader title="Find My Photos" description="Race photos from your events" />
        <EmptyState
          icon={Camera}
          title="No physical events yet"
          action={
            <Button asChild>
              <Link href="/runner/events">Explore events</Link>
            </Button>
          }
        >
          Register for a physical race to find your event photos here.
        </EmptyState>
      </div>
    )
  }

  if (selectedEvent) {
    const { data, error } = await loadEventGallery(supabase, selectedEvent.id)
    const showGallery = hasGalleryContent(data, returnedPurchaseId)

    return (
      <div className="flex w-full flex-col gap-5 px-5 pt-4 pb-6">
        <PageHeader title="Find My Photos" description="Race photos from your events" />
        <PhotosEventFilter events={physicalEvents} selectedEventId={selectedEventId} />

        {Boolean(error) && (
          <p role="alert" className="flex items-center gap-2.5 rounded-xl bg-destructive/10 p-4 text-sm text-destructive">
            <CircleAlert aria-hidden="true" className="size-5 shrink-0" />
            Could not load your photos. Please try again.
          </p>
        )}

        {showGallery ? (
          <RunnerPhotoGallery
            eventId={selectedEvent.id}
            bibNumber={selectedEvent.bib_number}
            data={data}
            returnedPurchaseId={returnedPurchaseId}
          />
        ) : (
          !error && (
            <EmptyState icon={Camera} title="No photos found yet">
              Photos are still being matched to bib numbers. Yours appear here once they are found.
            </EmptyState>
          )
        )}
      </div>
    )
  }

  const galleries = await Promise.all(
    physicalEvents.map(async (event) => {
      const result = await loadEventGallery(supabase, event.id)
      return { event, ...result }
    }),
  )

  const hasError = galleries.some((g) => Boolean(g.error))
  const populated = galleries.filter((g) => {
    const matchedPurchase = matchesPurchase(g.data, returnedPurchaseId) ? returnedPurchaseId : null
    return hasGalleryContent(g.data, matchedPurchase)
  })

  return (
    <div className="flex w-full flex-col gap-5 px-5 pt-4 pb-6">
      <PageHeader title="Find My Photos" description="Race photos from your events" />
      <PhotosEventFilter events={physicalEvents} selectedEventId={selectedEventId} />

      {hasError && (
        <p role="alert" className="flex items-center gap-2.5 rounded-xl bg-destructive/10 p-4 text-sm text-destructive">
          <CircleAlert aria-hidden="true" className="size-5 shrink-0" />
          Some event photos could not be loaded. Please try again.
        </p>
      )}

      {populated.length > 0 ? (
        <div className="flex flex-col gap-6">
          {populated.map(({ event, data }) => {
            const matchedPurchase = matchesPurchase(data, returnedPurchaseId) ? returnedPurchaseId : null
            return (
              <section key={event.id} aria-labelledby={`event-photos-${event.id}`} className="flex flex-col gap-3">
                <div>
                  <h2 id={`event-photos-${event.id}`} className="text-lg leading-snug font-semibold text-foreground">
                    {event.name}
                  </h2>
                  <p className="text-sm text-muted-foreground">
                    {formatDay(event.event_date, {
                      weekday: 'short',
                      day: 'numeric',
                      month: 'short',
                      year: 'numeric',
                    })}
                  </p>
                </div>
                <RunnerPhotoGallery
                  eventId={event.id}
                  bibNumber={event.bib_number}
                  data={data}
                  returnedPurchaseId={matchedPurchase}
                />
              </section>
            )
          })}
        </div>
      ) : (
        !hasError && (
          <EmptyState icon={Camera} title="No photos found yet">
            Photos from your registered events are still being matched to bib numbers. Yours appear here once they are found.
          </EmptyState>
        )
      )}
    </div>
  )
}
