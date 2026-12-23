import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ArrowLeft, CircleAlert } from 'lucide-react'
import { PageHeader } from '@/components/app/page-header'
import { StatTile } from '@/components/app/stat-tile'
import { PhotoBatchFilter } from '@/components/events/photo-batch-filter'
import { PhotoBatchList } from '@/components/events/photo-batch-list'
import { PhotoGallerySection } from '@/components/events/photo-gallery-section'
import { photoPageHref } from '@/components/events/photo-manager-parts'
import { PhotoManagerNavigation } from '@/components/events/photo-manager-navigation'
import { PhotoManagerTabs } from '@/components/events/photo-manager-tabs'
import { PhotoPricingPanel } from '@/components/events/photo-pricing-panel'
import { PhotoRejectedSection } from '@/components/events/photo-rejected-section'
import { PhotoReviewSection } from '@/components/events/photo-review-section'
import { PhotoUploader } from '@/components/events/photo-uploader'
import { ReviewPhotosButton } from '@/components/events/review-photos-button'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { TabsContent } from '@/components/ui/tabs'
import { PHOTO_BATCH_COLUMNS, RECENT_PHOTO_BATCH_LIMIT, type PhotoBatch } from '@/lib/photo-batches'
import { loadPhotoManager, type PhotoManagerQuery } from '@/lib/photo-manager'
import { loadPhotoPricing } from '@/lib/photo-pricing-server'
import { createClient } from '@/lib/supabase/server'

export const metadata: Metadata = {
  title: 'Photo management - Pelikat',
  description: 'Upload race photos and match them to runners by bib number',
}

export default async function OrganizerEventPhotosPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<PhotoManagerQuery>
}) {
  const [{ id }, query, supabase] = await Promise.all([params, searchParams, createClient()])

  const [{ data: event, error: eventError }, { data: recentBatches }, photos, pricing] = await Promise.all([
    supabase.from('events').select('id, name, organizer_id').eq('id', id).single(),
    supabase
      .from('photo_batches')
      .select(PHOTO_BATCH_COLUMNS)
      .eq('event_id', id)
      .order('created_at', { ascending: false })
      .limit(RECENT_PHOTO_BATCH_LIMIT),
    loadPhotoManager(supabase, id, query),
    loadPhotoPricing(supabase, id, 'organizer'),
  ])

  if (eventError && eventError.code !== 'PGRST116') {
    throw new Error(`Could not load event photo manager: ${eventError.message}`)
  }

  if (!event) {
    notFound()
  }

  const { activeTab, position, stats, galleryCount, rejectedCount } = photos

  return (
    <div className="mx-auto flex w-full max-w-[1440px] flex-col gap-5 px-4 pt-2 pb-8 sm:px-6">
      <div className="flex items-start gap-1">
        <Button asChild variant="ghost" size="icon" className="-ml-3 shrink-0">
          <Link href={`/organizer/events/${id}`} aria-label="Back to event">
            <ArrowLeft aria-hidden="true" className="size-5" />
          </Link>
        </Button>
        <PageHeader
          className="min-w-0 flex-1 pt-1"
          title="Photo management"
          description={event.name}
          actions={
            stats.review > 0 && (
              // Counts bibs: one photo can have several. On wide screens the photos are already beside the upload column.
              <ReviewPhotosButton
                isOpen={activeTab === 'review'}
                href={photoPageHref(position, 'review', position.reviewPage)}
                className="xl:hidden"
              >
                Review {stats.review.toLocaleString()} {stats.review === 1 ? 'bib' : 'bibs'}
              </ReviewPhotosButton>
            )
          }
        />
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatTile label="Photos" value={stats.total.toLocaleString()} />
        <StatTile label="Auto-tagged" value={stats.auto.toLocaleString()} />
        <StatTile
          label="Need review"
          value={stats.review.toLocaleString()}
          className={stats.review > 0 ? 'bg-attention text-attention-foreground [&_p]:text-inherit' : undefined}
        />
        <StatTile label="Confirmed" value={stats.confirmed.toLocaleString()} />
      </div>

      {photos.error && (
        <div role="alert" className="flex items-start gap-3 rounded-2xl bg-destructive/10 p-4 text-destructive">
          <CircleAlert aria-hidden="true" className="mt-0.5 size-5 shrink-0" />
          <div className="min-w-0">
            <p className="font-semibold">Could not load photo tags</p>
            <p className="text-sm wrap-break-word">{photos.error.message}</p>
          </div>
        </div>
      )}

      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-5 xl:grid-cols-[400px_minmax(0,1fr)]">
        <div className="flex flex-col gap-5">
          <Card>
            <CardHeader>
              <CardTitle>Upload photos</CardTitle>
              <CardDescription>
                Upload race photos. They are queued for AI tagging as soon as the upload finishes.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <PhotoUploader eventId={event.id} />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Processing batches</CardTitle>
              <CardDescription>Photos are tagged in the background, so you can leave this page.</CardDescription>
            </CardHeader>
            <CardContent>
              <PhotoBatchList eventId={event.id} initialBatches={(recentBatches ?? []) as PhotoBatch[]} />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>HD photo sales</CardTitle>
              <CardDescription>
                Runners always get a free watermarked copy. Set what they pay to download your organization’s photos
                in full resolution. Third-party photos are never sold through Pelikat.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <PhotoPricingPanel
                eventId={event.id}
                seller="organizer"
                initial={pricing.initial}
                feePct={pricing.feePct}
                loadError={pricing.loadError}
              />
            </CardContent>
          </Card>
        </div>

        <section id="photos" aria-labelledby="photos-title" className="flex min-w-0 scroll-mt-20 flex-col gap-4">
          <PhotoManagerNavigation activeTab={activeTab} position={position}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 id="photos-title" className="text-lg leading-snug font-semibold">Photos</h2>
              <PhotoBatchFilter batches={photos.batchOptions} />
            </div>
            <PhotoManagerTabs
              reviewCount={stats.review}
              galleryCount={galleryCount}
              rejectedCount={rejectedCount}
            >
              <TabsContent value={activeTab}>
                {activeTab === 'review' && (
                  <PhotoReviewSection photos={photos.reviewPhotoGroups} total={stats.review} position={position} />
                )}
                {activeTab === 'gallery' && (
                  <PhotoGallerySection photos={photos.galleryPhotos} total={galleryCount} position={position} />
                )}
                {activeTab === 'rejected' && (
                  <PhotoRejectedSection photos={photos.rejectedPhotoGroups} total={rejectedCount} position={position} />
                )}
              </TabsContent>
            </PhotoManagerTabs>
          </PhotoManagerNavigation>
        </section>
      </div>
    </div>
  )
}
