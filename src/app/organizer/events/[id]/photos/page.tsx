import { statusLabel } from '@/components/ui/status-tag'
import { createClient } from '@/lib/supabase/server'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { ImageIcon, CheckCircle, ArrowLeft } from 'lucide-react'
import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { TabsContent } from '@/components/ui/tabs'
import { notFound } from 'next/navigation'
import { PhotoUploader } from '@/components/events/photo-uploader'
import { PhotoBatchFilter } from '@/components/events/photo-batch-filter'
import { PhotoBatchList } from '@/components/events/photo-batch-list'
import {
  PhotoManagerTabs,
} from '@/components/events/photo-manager-tabs'
import { buildPhotoManagerHref, type PhotoTab } from '@/components/events/photo-manager-shared'
import { PhotoReviewActions } from '@/components/events/photo-review-actions'
import { PhotoGalleryTagActions } from '@/components/events/photo-gallery-tag-actions'
import { PhotoAddBibForm } from '@/components/events/photo-add-bib-form'
import { PhotoRestoreActions } from '@/components/events/photo-restore-actions'
import { PhotoPreviewDialog } from '@/components/events/photo-preview-dialog'
import type { Metadata } from 'next'
import { PHOTO_BATCH_COLUMNS, RECENT_PHOTO_BATCH_LIMIT, type PhotoBatch } from '@/lib/photo-batches'
import {
  chunkArray,
  createPhotoDisplayMap,
  getEventPhotoSummary,
} from '@/lib/photo-signed-urls'
import { eventPageUrl, ownerBadgeLabel, type PhotoOwnerType } from '@/lib/photos'
import { loadPhotoPricing } from '@/lib/photo-pricing-server'
import { PhotoPricingPanel } from '@/components/events/photo-pricing-panel'
import { getSafeRunnerProfiles } from '@/lib/runner-profiles-safe'

export const metadata: Metadata = {
  title: 'Photo management - Pelikat',
  description: 'Upload race photos and match them to runners by bib number',
}

const REVIEW_PAGE_SIZE = 24
const GALLERY_PAGE_SIZE = 48
const REJECTED_PAGE_SIZE = 24
const PHOTO_TAG_COLUMNS =
  'id, storage_path, bib_number, confidence, status, registration_id, runner_id, created_at'
const SIBLING_PATH_CHUNK_SIZE = 15
const REGISTRATION_ID_CHUNK_SIZE = 200

function parsePage(value: string | string[] | undefined) {
  const rawValue = Array.isArray(value) ? value[0] : value
  const page = Number.parseInt(rawValue ?? '1', 10)
  return Number.isFinite(page) && page > 0 ? page : 1
}

function clampPage(page: number, total: number, pageSize: number) {
  const totalPages = Math.max(1, Math.ceil(total / pageSize))
  return Math.min(page, totalPages)
}

function getPageRange(page: number, total: number, pageSize: number) {
  if (total === 0) return '0 of 0'

  const start = (page - 1) * pageSize + 1
  const end = Math.min(page * pageSize, total)
  return `${start}-${end} of ${total}`
}

type PhotoTagRecord = {
  id: string
  storage_path: string | null
  bib_number: string | null
  confidence: number | null
  status: string | null
  registration_id: string | null
  runner_id: string | null
}

type PhotoWithUrl = PhotoTagRecord & {
  fileName: string
  url: string | null
  ownerType: PhotoOwnerType | null
  ownerName: string | null
  registration: { id: string; bib_number: string | null } | null
  runner: { id: string; full_name: string | null } | null
}

type PhotoGroup = PhotoWithUrl & {
  bibNumbers: string[]
  tagCount: number
  tags: PhotoWithUrl[]
}

function PhotoPaginationControls({
  eventId,
  tab,
  currentPage,
  reviewPage,
  galleryPage,
  rejectedPage,
  total,
  pageSize,
  batchId,
}: {
  eventId: string
  tab: PhotoTab
  currentPage: number
  reviewPage: number
  galleryPage: number
  rejectedPage: number
  total: number
  pageSize: number
  batchId: string | null
}) {
  const hasPrevious = currentPage > 1
  const hasNext = currentPage * pageSize < total
  const previousPage = currentPage - 1
  const nextPage = currentPage + 1
  const previousHref = buildPhotoManagerHref(
    eventId,
    tab,
    tab === 'review' ? previousPage : reviewPage,
    tab === 'gallery' ? previousPage : galleryPage,
    tab === 'rejected' ? previousPage : rejectedPage,
    batchId
  )
  const nextHref = buildPhotoManagerHref(
    eventId,
    tab,
    tab === 'review' ? nextPage : reviewPage,
    tab === 'gallery' ? nextPage : galleryPage,
    tab === 'rejected' ? nextPage : rejectedPage,
    batchId
  )

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border bg-muted/20 px-3 py-2">
      <p className="text-sm text-muted-foreground">
        Showing {getPageRange(currentPage, total, pageSize)}
      </p>
      <div className="flex items-center gap-2">
        {hasPrevious ? (
          <Button asChild variant="outline" size="sm">
            <Link href={previousHref}>Previous</Link>
          </Button>
        ) : (
          <Button variant="outline" size="sm" disabled>
            Previous
          </Button>
        )}
        <Badge variant="outline">Page {currentPage}</Badge>
        {hasNext ? (
          <Button asChild variant="outline" size="sm">
            <Link href={nextHref}>Next</Link>
          </Button>
        ) : (
          <Button variant="outline" size="sm" disabled>
            Next
          </Button>
        )}
      </div>
    </div>
  )
}

function getBibBadgeClass(photo: { status?: string | null; registration_id?: string | null }) {
  if (photo.status === 'discarded') {
    return 'border-destructive/60 bg-destructive/10 text-destructive'
  }

  if (photo.status === 'auto' || photo.status === 'confirmed' || photo.registration_id) {
    return 'border-success/60 bg-success/10 text-success'
  }

  return ''
}

function getTagMatchText(photo: { runner?: { full_name?: string | null } | null; registration_id?: string | null }) {
  if (photo.runner?.full_name) return photo.runner.full_name
  if (photo.registration_id) return 'Matched registration'
  return 'No registration match found'
}

function groupPhotosByStoragePath(sourcePhotos: PhotoWithUrl[]): PhotoGroup[] {
  return Array.from(
    sourcePhotos.reduce((groups: Map<string, PhotoGroup>, photo) => {
      const groupKey = photo.storage_path || photo.id
      const currentGroup = groups.get(groupKey)

      if (currentGroup) {
        currentGroup.tags.push(photo)

        if (photo.bib_number && !currentGroup.bibNumbers.includes(photo.bib_number)) {
          currentGroup.bibNumbers.push(photo.bib_number)
        }

        currentGroup.tagCount += 1

        if (
          photo.confidence != null &&
          (currentGroup.confidence == null || photo.confidence > currentGroup.confidence)
        ) {
          currentGroup.confidence = photo.confidence
        }
      } else {
        groups.set(groupKey, {
          ...photo,
          bibNumbers: photo.bib_number ? [photo.bib_number] : [],
          tagCount: 1,
          tags: [photo],
        })
      }

      return groups
    }, new Map<string, PhotoGroup>())
      .values()
  )
}

export default async function OrganizerEventPhotosPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<{
    tab?: string
    batchId?: string
    reviewPage?: string
    galleryPage?: string
    rejectedPage?: string
  }>
}) {
  const [{ id }, query, supabase] = await Promise.all([
    params,
    searchParams,
    createClient(),
  ])

  const { data: event, error: eventError } = await supabase
    .from('events')
    .select('id, name, organizer_id, slug')
    .eq('id', id)
    .single()

  if (eventError && eventError.code !== 'PGRST116') {
    throw new Error(`Could not load event photo manager: ${eventError.message}`)
  }

  if (!event) {
    notFound()
  }

  const requestedReviewPage = parsePage(query.reviewPage)
  const requestedGalleryPage = parsePage(query.galleryPage)
  const requestedRejectedPage = parsePage(query.rejectedPage)
  const selectedBatchId = query.batchId && query.batchId !== 'all' ? query.batchId : null

  const [{ data: recentBatches }, summary, organizerPricing] = await Promise.all([
    supabase
      .from('photo_batches')
      .select(PHOTO_BATCH_COLUMNS)
      .eq('event_id', event.id)
      .order('created_at', { ascending: false })
      .limit(RECENT_PHOTO_BATCH_LIMIT),
    getEventPhotoSummary(supabase, id, selectedBatchId),
    loadPhotoPricing(supabase, id, 'organizer'),
  ])

  const batchOptions = summary.batches.map((batch, index) => ({
    id: batch.id,
    count: batch.count,
    label: `Batch ${index + 1} - ${batch.id.slice(0, 8)}`,
  }))

  const stats = {
    total: summary.stats.total,
    auto: summary.stats.auto,
    review: summary.stats.review,
    confirmed: summary.stats.confirmed,
  }
  const galleryCount = summary.galleryCount
  const rejectedCount = summary.rejectedCount
  const reviewPage = clampPage(requestedReviewPage, stats.review, REVIEW_PAGE_SIZE)
  const galleryPage = clampPage(requestedGalleryPage, galleryCount, GALLERY_PAGE_SIZE)
  const rejectedPage = clampPage(requestedRejectedPage, rejectedCount, REJECTED_PAGE_SIZE)
  const reviewFrom = (reviewPage - 1) * REVIEW_PAGE_SIZE
  const galleryFrom = (galleryPage - 1) * GALLERY_PAGE_SIZE
  const rejectedFrom = (rejectedPage - 1) * REJECTED_PAGE_SIZE
  const activeTab: PhotoTab = query.tab === 'rejected'
    ? 'rejected'
    : query.tab === 'gallery'
    ? 'gallery'
    : query.tab === 'review'
    ? 'review'
    : stats.review > 0
    ? 'review'
    : 'gallery'

  // Batch predicate applied inline at each call site: a typed helper over the
  // untyped supabase builder (generic constraint OR concrete
  // PostgrestFilterBuilder) makes tsc expand the whole filter chain
  // recursively and fail with TS2589. Plain reassignment keeps the inferred
  // builder type intact since eq() returns `this`.

  let activeRows: PhotoTagRecord[] = []
  let activeTabError: { message: string } | null = null
  let siblingRows: PhotoTagRecord[] = []
  let siblingError: { message: string } | null = null
  let reviewStoragePathSet = new Set<string>()
  let galleryPhotoIds = new Set<string>()
  let rejectedPhotoIds = new Set<string>()

  if (activeTab === 'review' && stats.review > 0) {
    let reviewQuery = supabase
      .from('photo_tags')
      .select(PHOTO_TAG_COLUMNS)
      .eq('event_id', id)
      .eq('status', 'review')
    if (selectedBatchId) reviewQuery = reviewQuery.eq('batch_id', selectedBatchId)
    const reviewResult = await reviewQuery
      .order('created_at', { ascending: false })
      .range(reviewFrom, reviewFrom + REVIEW_PAGE_SIZE - 1)

    activeRows = (reviewResult.data ?? []) as PhotoTagRecord[]
    activeTabError = reviewResult.error

    const reviewStoragePaths = Array.from(
      new Set(
        activeRows
          .map((photo) => photo.storage_path)
          .filter((storagePath): storagePath is string => Boolean(storagePath))
      )
    )
    reviewStoragePathSet = new Set(reviewStoragePaths)

    if (reviewStoragePaths.length > 0) {
      const siblingResults = await Promise.all(
        chunkArray(reviewStoragePaths, SIBLING_PATH_CHUNK_SIZE).map((chunk) => {
          let siblingQuery = supabase
            .from('photo_tags')
            .select(PHOTO_TAG_COLUMNS)
            .eq('event_id', id)
            .in('storage_path', chunk)
          if (selectedBatchId) siblingQuery = siblingQuery.eq('batch_id', selectedBatchId)
          return siblingQuery.order('created_at', { ascending: true })
        })
      )

      siblingRows = siblingResults.flatMap((result) => (result.data ?? []) as PhotoTagRecord[])
      siblingError = siblingResults.find((result) => result.error)?.error ?? null
    }
  } else if (activeTab === 'gallery' && galleryCount > 0) {
    let galleryQuery = supabase
      .from('photo_tags')
      .select(PHOTO_TAG_COLUMNS)
      .eq('event_id', id)
      .in('status', ['auto', 'confirmed'])
    if (selectedBatchId) galleryQuery = galleryQuery.eq('batch_id', selectedBatchId)
    const galleryResult = await galleryQuery
      .order('created_at', { ascending: false })
      .range(galleryFrom, galleryFrom + GALLERY_PAGE_SIZE - 1)

    activeRows = (galleryResult.data ?? []) as PhotoTagRecord[]
    activeTabError = galleryResult.error
    galleryPhotoIds = new Set(activeRows.map((photo) => photo.id))
  } else if (activeTab === 'rejected' && rejectedCount > 0) {
    let rejectedQuery = supabase
      .from('photo_tags')
      .select(PHOTO_TAG_COLUMNS)
      .eq('event_id', id)
      .eq('status', 'discarded')
    if (selectedBatchId) rejectedQuery = rejectedQuery.eq('batch_id', selectedBatchId)
    const rejectedResult = await rejectedQuery
      .order('created_at', { ascending: false })
      .range(rejectedFrom, rejectedFrom + REJECTED_PAGE_SIZE - 1)

    activeRows = (rejectedResult.data ?? []) as PhotoTagRecord[]
    activeTabError = rejectedResult.error
    rejectedPhotoIds = new Set(activeRows.map((photo) => photo.id))
  }

  const photosById = new Map(
    [...activeRows, ...siblingRows].map((photo) => [photo.id, photo])
  )
  const photos = Array.from(photosById.values())
  const photosError = summary.error ?? activeTabError ?? siblingError

  const needMatchMetadata = activeTab !== 'rejected'
  const registrationIds = needMatchMetadata
    ? Array.from(
        new Set(
          photos
            .map((photo) => photo.registration_id)
            .filter((registrationId): registrationId is string => Boolean(registrationId))
        )
      )
    : []
  const runnerIds = needMatchMetadata
    ? Array.from(
        new Set(
          photos
            .map((photo) => photo.runner_id)
            .filter((runnerId): runnerId is string => Boolean(runnerId))
        )
      )
    : []

  const [displayMap, registrationBatches, runnerById] = await Promise.all([
    createPhotoDisplayMap(
      supabase,
      id,
      photos.map((photo) => photo.storage_path),
      3600
    ),
    registrationIds.length > 0
      ? Promise.all(
          chunkArray(registrationIds, REGISTRATION_ID_CHUNK_SIZE).map((chunk) =>
            supabase.from('registrations').select('id, bib_number').in('id', chunk)
          )
        )
      : Promise.resolve([]),
    runnerIds.length > 0
      ? getSafeRunnerProfiles(supabase, runnerIds, 'id, full_name')
      : Promise.resolve(new Map()),
  ])

  const registrationById = new Map(
    registrationBatches
      .flatMap((batch) => batch.data ?? [])
      .map((registration) => [registration.id, registration])
  )

  const photosWithUrls: PhotoWithUrl[] = photos.map((photo) => {
    const registration = photo.registration_id
      ? (registrationById.get(photo.registration_id) as PhotoWithUrl['registration'] | undefined) ?? null
      : null
    const runner = photo.runner_id
      ? (runnerById.get(photo.runner_id) as PhotoWithUrl['runner'] | undefined) ?? null
      : null

    if (!photo.storage_path) {
      return { ...photo, registration, runner, fileName: 'Uploaded photo', url: null, ownerType: null, ownerName: null }
    }

    return {
      ...photo,
      registration,
      runner,
      fileName: photo.storage_path.split('/').pop() ?? 'Uploaded photo',
      url: displayMap.get(photo.storage_path)?.url ?? null,
      ownerType: displayMap.get(photo.storage_path)?.ownerType ?? null,
      ownerName: displayMap.get(photo.storage_path)?.ownerName ?? null,
    }
  })

  const reviewPhotos = photosWithUrls.filter((photo) =>
    Boolean(photo.storage_path && reviewStoragePathSet.has(photo.storage_path))
  )
  const galleryPhotos = photosWithUrls.filter((photo) =>
    galleryPhotoIds.has(photo.id) && (photo.status === 'auto' || photo.status === 'confirmed')
  )
  const rejectedPhotos = photosWithUrls.filter((photo) =>
    rejectedPhotoIds.has(photo.id) && photo.status === 'discarded'
  )

  const reviewPhotoGroups = groupPhotosByStoragePath(reviewPhotos)
  const rejectedPhotoGroups = groupPhotosByStoragePath(rejectedPhotos)
  const renderReviewPhotoDetails = (photo: PhotoGroup) => (
    <div className="space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-xs font-medium text-muted-foreground">
            Detected BIBs
          </p>
          {photo.tags.some((tag) => tag.bib_number) ? (
            <div className="mt-1 flex flex-wrap gap-1.5">
              {photo.tags
                .filter((tag) => tag.bib_number)
                .map((tag) => (
                  <Badge
                    key={tag.id}
                    variant="outline"
                    className={`text-base font-medium ${getBibBadgeClass(tag)}`}
                  >
                    {tag.bib_number}
                  </Badge>
                ))}
            </div>
          ) : (
            <p className="text-2xl font-medium leading-none">Unknown</p>
          )}
        </div>
        <Badge variant="secondary">
          {photo.tagCount} tag{photo.tagCount !== 1 ? 's' : ''}
        </Badge>
      </div>
      <div className="space-y-2">
        {photo.tags.map((tag) => (
          <div
            key={tag.id}
            className="space-y-3 rounded-md border border-border bg-background/40 p-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Badge
                  variant="outline"
                  className={`text-sm font-medium ${getBibBadgeClass(tag)}`}
                >
                  {tag.bib_number || 'Unknown'}
                </Badge>
                <div>
                  <p className="text-sm font-medium">{getTagMatchText(tag)}</p>
                  <p className="text-xs text-muted-foreground">
                    {tag.status === 'review'
                      ? tag.registration_id
                        ? 'Ready for confirmation'
                        : 'Waiting for manual match or bib correction'
                      : tag.status}
                  </p>
                </div>
              </div>
              {tag.status !== 'review' && (
                <Badge
                  variant={tag.status === 'discarded' ? 'outline' : 'default'}
                  className={getBibBadgeClass(tag)}
                >
                  {statusLabel(tag.status)}
                </Badge>
              )}
            </div>
            {tag.status === 'review' && (
              <PhotoReviewActions
                eventId={id}
                photoTagId={tag.id}
                storagePath={tag.storage_path ?? ''}
                detectedBib={tag.bib_number}
              />
            )}
          </div>
        ))}
      </div>
      {photo.storage_path && (
        <PhotoAddBibForm eventId={id} storagePath={photo.storage_path} />
      )}
      <div className="flex items-center justify-between gap-3 text-xs text-muted-foreground">
        <span className="truncate" title={photo.storage_path ?? undefined}>
          {photo.fileName}
        </span>
        <span className="shrink-0">Storage saved</span>
      </div>
    </div>
  )

  return (
    <div className="space-y-6 px-4 sm:px-6 py-6">
      {/* Header */}
      <div className="flex items-center gap-4">
        <Link href={`/organizer/events/${id}`}>
          <Button variant="ghost" size="icon">
            <ArrowLeft className="h-4 w-4" />
          </Button>
        </Link>
        <div className="flex-1">
          <h1 className="text-3xl font-medium tracking-tight">Photo management</h1>
          <p className="text-muted-foreground">Photos for {event.name}, matched to runners by bib number</p>
        </div>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        {[
          { label: 'Photos', value: stats.total, warn: false },
          { label: 'Auto-tagged', value: stats.auto, warn: false },
          { label: 'Need review', value: stats.review, warn: stats.review > 0 },
          { label: 'Confirmed', value: stats.confirmed, warn: false },
        ].map(stat => (
          <div key={stat.label} className="rounded-xl border border-border bg-card p-5">
            <p className="text-[13px] text-muted-foreground">{stat.label}</p>
            <p className={`mt-2 text-[28px] leading-none font-medium tabular-nums ${stat.warn ? 'text-warning' : 'text-foreground'}`}>{stat.value.toLocaleString()}</p>
          </div>
        ))}
      </div>

      {photosError && (
        <Card className="border-destructive/40 bg-destructive/5">
          <CardContent className="py-4">
            <p className="text-sm font-medium text-destructive">Could not load photo tags</p>
            <p className="mt-1 text-xs text-muted-foreground">{photosError.message}</p>
          </CardContent>
        </Card>
      )}

      {/* Upload Section — client component */}
      <Card className="border-border">
        <CardHeader>
          <div className="flex items-center justify-between">
            <div>
              <CardTitle>Upload photos</CardTitle>
              <CardDescription>
                Upload race photos. They are queued for AI tagging as soon as the upload finishes.
              </CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <PhotoUploader eventId={event.id} eventPageUrl={eventPageUrl(event.slug)} />
        </CardContent>
      </Card>

      <Card className="border-border">
        <CardHeader>
          <CardTitle>Processing batches</CardTitle>
          <CardDescription>
            Photos are tagged in the background, so you can leave this page. Each batch shows how many
            photos were auto-tagged, flagged for review, had no BIB, or failed.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <PhotoBatchList eventId={event.id} initialBatches={(recentBatches ?? []) as PhotoBatch[]} />
        </CardContent>
      </Card>

      <Card className="border-border">
        <CardHeader>
          <CardTitle>HD photo sales</CardTitle>
          <CardDescription>
            Runners always get a free watermarked copy. Set what they pay to download your organization’s
            photos in full resolution. Third-party photos are never sold through Pelikat.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <PhotoPricingPanel
            eventId={event.id}
            seller="organizer"
            initial={organizerPricing.initial}
            feePct={organizerPricing.feePct}
            loadError={organizerPricing.loadError}
          />
        </CardContent>
      </Card>

      <PhotoBatchFilter batches={batchOptions} selectedBatchId={selectedBatchId} />

      <PhotoManagerTabs
        eventId={id}
        activeTab={activeTab}
        reviewPage={reviewPage}
        galleryPage={galleryPage}
        rejectedPage={rejectedPage}
        batchId={selectedBatchId}
        reviewCount={stats.review}
        galleryCount={galleryCount}
        rejectedCount={rejectedCount}
      >
        {activeTab === 'review' && (
          <TabsContent value="review">
          <Card className="border-border">
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <CardTitle>Review queue</CardTitle>
                  <CardDescription>Photos that need organizer confirmation before runners see them</CardDescription>
                </div>
                <Badge variant={reviewPhotos.length > 0 ? 'secondary' : 'outline'}>
                  {stats.review} need review
                </Badge>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <PhotoPaginationControls
                eventId={id}
                tab="review"
                currentPage={reviewPage}
                reviewPage={reviewPage}
                galleryPage={galleryPage}
                rejectedPage={rejectedPage}
                total={stats.review}
                pageSize={REVIEW_PAGE_SIZE}
                batchId={selectedBatchId}
              />
              {reviewPhotoGroups.length > 0 ? (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
                  {reviewPhotoGroups.map((photo, index) => {
                    const triggerId = `review-photo-${photo.id}`
                    const previousPhoto = reviewPhotoGroups[index - 1]
                    const nextPhoto = reviewPhotoGroups[index + 1]
                    const previousHref = !previousPhoto && reviewPage > 1
                      ? buildPhotoManagerHref(
                        id,
                        'review',
                        reviewPage - 1,
                        galleryPage,
                        rejectedPage,
                        selectedBatchId
                      )
                      : undefined
                    const nextHref = !nextPhoto && reviewPage * REVIEW_PAGE_SIZE < stats.review
                      ? buildPhotoManagerHref(
                        id,
                        'review',
                        reviewPage + 1,
                        galleryPage,
                        rejectedPage,
                        selectedBatchId
                      )
                      : undefined

                    return (
                      <div
                        key={photo.id}
                        className="overflow-hidden rounded-lg border border-border bg-card"
                      >
                        <PhotoPreviewDialog
                          src={photo.url}
                          alt={`Review photo for BIB ${photo.bib_number ?? 'unknown'}`}
                          title="Review photo preview"
                          description={photo.fileName}
                          thumbnailClassName="relative aspect-[4/3] w-full bg-secondary"
                          thumbnailImageClassName="object-contain"
                          sizes="(max-width: 640px) 100vw, (max-width: 1280px) 50vw, 33vw"
                          details={renderReviewPhotoDetails(photo)}
                          triggerId={triggerId}
                          previousTriggerId={previousPhoto ? `review-photo-${previousPhoto.id}` : undefined}
                          nextTriggerId={nextPhoto ? `review-photo-${nextPhoto.id}` : undefined}
                          previousHref={previousHref}
                          nextHref={nextHref}
                        >
                          {photo.ownerType && photo.ownerType !== 'organizer' && (
                            <Badge variant="outline" className="absolute left-3 top-3 bg-background/85">
                              {ownerBadgeLabel(photo.ownerType, photo.ownerName)}
                            </Badge>
                          )}
                          {photo.confidence != null && (
                            <Badge variant="outline" className="absolute right-3 top-3 bg-background/85">
                              {(photo.confidence * 100).toFixed(0)}%
                            </Badge>
                          )}
                        </PhotoPreviewDialog>
                        <div className="p-4">
                          {renderReviewPhotoDetails(photo)}
                        </div>
                      </div>
                    )
                  })}
                </div>
              ) : (
                <div className="rounded-lg border border-dashed border-border py-10 text-center">
                  <CheckCircle className="mx-auto mb-3 h-10 w-10 text-success" />
                  <p className="text-sm font-medium">No photos need review</p>
                  <p className="mt-1 text-sm text-muted-foreground">
                    Review items will appear here after auto tagging.
                  </p>
                </div>
              )}
              {reviewPhotoGroups.length > 0 && (
                <PhotoPaginationControls
                  eventId={id}
                  tab="review"
                  currentPage={reviewPage}
                  reviewPage={reviewPage}
                  galleryPage={galleryPage}
                  rejectedPage={rejectedPage}
                  total={stats.review}
                  pageSize={REVIEW_PAGE_SIZE}
                  batchId={selectedBatchId}
                />
              )}
            </CardContent>
          </Card>
        </TabsContent>
        )}

        {activeTab === 'gallery' && (
        <TabsContent value="gallery">
          <Card className="border-border">
            <CardHeader>
              <CardTitle>Photo gallery</CardTitle>
              <CardDescription>Auto-tagged and confirmed photos from this event</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <PhotoPaginationControls
                eventId={id}
                tab="gallery"
                currentPage={galleryPage}
                reviewPage={reviewPage}
                galleryPage={galleryPage}
                rejectedPage={rejectedPage}
                total={galleryCount}
                pageSize={GALLERY_PAGE_SIZE}
                batchId={selectedBatchId}
              />
              {galleryPhotos.length > 0 ? (
                <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-4">
                  {galleryPhotos.map((photo) => (
                    <div
                      key={photo.id}
                      className="relative aspect-square overflow-hidden rounded-lg bg-secondary"
                    >
                      <PhotoPreviewDialog
                        src={photo.url}
                        alt={`BIB ${photo.bib_number ?? 'unknown'}`}
                        title="Gallery photo preview"
                        description={photo.fileName}
                        thumbnailClassName="absolute inset-0 bg-secondary"
                        thumbnailImageClassName="object-cover"
                        sizes="(max-width: 768px) 50vw, 16vw"
                      />
                      <div className="absolute bottom-0 left-0 right-0 z-10 p-2 bg-gradient-to-t from-black/80 to-transparent">
                        <p className="text-white text-xs font-medium">
                          {photo.runner?.full_name || 'Unmatched runner'}
                        </p>
                        <p className="text-white/80 text-xs">
                          BIB: {photo.bib_number || 'N/A'}
                        </p>
                        <div className="mt-1 flex flex-wrap gap-1">
                          <Badge
                            variant={
                              photo.status === 'confirmed'
                                ? 'default'
                                : photo.status === 'review'
                                ? 'secondary'
                                : 'outline'
                            }
                            className="text-xs"
                          >
                            {statusLabel(photo.status)}
                          </Badge>
                          {photo.ownerType && photo.ownerType !== 'organizer' && (
                            <Badge variant="secondary" className="text-xs">
                              {photo.ownerType === 'pelikat' ? 'Pelikat' : photo.ownerName ?? 'Third-party'}
                            </Badge>
                          )}
                          {photo.registration_id && (
                            <Badge variant="outline" className="bg-background/80 text-xs">
                              matched
                            </Badge>
                          )}
                        </div>
                        <div className="mt-2">
                          <PhotoGalleryTagActions eventId={id} photoTagId={photo.id} />
                        </div>
                      </div>
                      {photo.confidence != null && (
                        <div className="absolute top-2 right-2 z-10">
                          <Badge variant="outline" className="bg-background/80 text-xs">
                            {(photo.confidence * 100).toFixed(0)}%
                          </Badge>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              ) : (
                <div className="text-center py-12">
                  <ImageIcon className="mx-auto h-12 w-12 text-muted-foreground mb-4" />
                  <p className="text-muted-foreground">No photos ready for gallery yet</p>
                  <p className="text-sm text-muted-foreground mt-1">
                    Auto-tagged and confirmed photos will appear here.
                  </p>
                </div>
              )}
              {galleryPhotos.length > 0 && (
                <PhotoPaginationControls
                  eventId={id}
                  tab="gallery"
                  currentPage={galleryPage}
                  reviewPage={reviewPage}
                  galleryPage={galleryPage}
                  rejectedPage={rejectedPage}
                  total={galleryCount}
                  pageSize={GALLERY_PAGE_SIZE}
                  batchId={selectedBatchId}
                />
              )}
            </CardContent>
          </Card>
        </TabsContent>
        )}

        {activeTab === 'rejected' && (
        <TabsContent value="rejected">
          <Card className="border-border">
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <CardTitle>Rejected</CardTitle>
                  <CardDescription>Tags hidden from runner galleries but still recoverable</CardDescription>
                </div>
                <Badge variant={rejectedCount > 0 ? 'secondary' : 'outline'}>
                  {rejectedCount} rejected
                </Badge>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <PhotoPaginationControls
                eventId={id}
                tab="rejected"
                currentPage={rejectedPage}
                reviewPage={reviewPage}
                galleryPage={galleryPage}
                rejectedPage={rejectedPage}
                total={rejectedCount}
                pageSize={REJECTED_PAGE_SIZE}
                batchId={selectedBatchId}
              />
              {rejectedPhotoGroups.length > 0 ? (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
                  {rejectedPhotoGroups.map((photo) => (
                    <div
                      key={photo.id}
                      className="overflow-hidden rounded-lg border border-border bg-card"
                    >
                      <PhotoPreviewDialog
                        src={photo.url}
                        alt={`Rejected photo for BIB ${photo.bib_number ?? 'unknown'}`}
                        title="Rejected photo preview"
                        description={photo.fileName}
                        thumbnailClassName="relative aspect-[4/3] w-full bg-secondary"
                        thumbnailImageClassName="object-contain opacity-75"
                        sizes="(max-width: 640px) 100vw, (max-width: 1280px) 50vw, 33vw"
                      >
                        {photo.confidence != null && (
                          <Badge variant="outline" className="absolute right-3 top-3 bg-background/85">
                            {(photo.confidence * 100).toFixed(0)}%
                          </Badge>
                        )}
                      </PhotoPreviewDialog>
                      <div className="space-y-3 p-4">
                        <div className="flex items-start justify-between gap-3">
                          <div>
                            <p className="text-xs font-medium text-muted-foreground">
                              Rejected BIBs
                            </p>
                            {photo.tags.some((tag) => tag.bib_number) ? (
                              <div className="mt-1 flex flex-wrap gap-1.5">
                                {photo.tags
                                  .filter((tag) => tag.bib_number)
                                  .map((tag) => (
                                  <Badge
                                    key={tag.id}
                                    variant="outline"
                                    className={`text-base font-medium ${getBibBadgeClass(tag)}`}
                                  >
                                    {tag.bib_number}
                                  </Badge>
                                ))}
                              </div>
                            ) : (
                              <p className="text-2xl font-medium leading-none">Unknown</p>
                            )}
                          </div>
                          <Badge variant="outline">
                            {photo.tagCount} tag{photo.tagCount !== 1 ? 's' : ''}
                          </Badge>
                        </div>
                        <div className="rounded-md border border-dashed border-border p-3">
                          <p className="text-sm font-medium">Rejected tags are hidden</p>
                          <p className="mt-1 text-xs text-muted-foreground">
                            Restore this image if the tags should return to manual review.
                          </p>
                        </div>
                        <PhotoRestoreActions
                          eventId={id}
                          storagePath={photo.storage_path ?? ''}
                        />
                        <div className="flex items-center justify-between gap-3 text-xs text-muted-foreground">
                          <span className="truncate" title={photo.storage_path ?? undefined}>
                            {photo.fileName}
                          </span>
                          <span className="shrink-0">Storage saved</span>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="rounded-lg border border-dashed border-border py-10 text-center">
                  <CheckCircle className="mx-auto mb-3 h-10 w-10 text-success" />
                  <p className="text-sm font-medium">No rejected tags</p>
                  <p className="mt-1 text-sm text-muted-foreground">
                    Rejected tags will appear here for recovery.
                  </p>
                </div>
              )}
              {rejectedPhotoGroups.length > 0 && (
                <PhotoPaginationControls
                  eventId={id}
                  tab="rejected"
                  currentPage={rejectedPage}
                  reviewPage={reviewPage}
                  galleryPage={galleryPage}
                  rejectedPage={rejectedPage}
                  total={rejectedCount}
                  pageSize={REJECTED_PAGE_SIZE}
                  batchId={selectedBatchId}
                />
              )}
            </CardContent>
          </Card>
        </TabsContent>
        )}
      </PhotoManagerTabs>
    </div>
  )
}
