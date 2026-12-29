import type { createClient } from '@/lib/supabase/server'
import type { PhotoTab } from '@/components/events/photo-manager-shared'
import { chunkArray, createPhotoDisplayMap, getEventPhotoSummary } from '@/lib/photo-signed-urls'
import type { PhotoOwnerType } from '@/lib/photos'
import { getSafeRunnerProfiles } from '@/lib/runner-profiles-safe'

export const REVIEW_PAGE_SIZE = 24
export const GALLERY_PAGE_SIZE = 24
export const REJECTED_PAGE_SIZE = 24
const PHOTO_TAG_COLUMNS =
  'id, storage_path, bib_number, confidence, status, registration_id, runner_id, created_at, reviewed_at'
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

type PhotoTagRecord = {
  id: string
  storage_path: string | null
  bib_number: string | null
  confidence: number | null
  status: string | null
  registration_id: string | null
  runner_id: string | null
  /** Set when a person, not the bib reader, last changed the status. */
  reviewed_at: string | null
}

export type PhotoWithUrl = PhotoTagRecord & {
  fileName: string
  url: string | null
  ownerType: PhotoOwnerType | null
  ownerName: string | null
  registration: { id: string; bib_number: string | null } | null
  runner: { id: string; full_name: string | null } | null
}

export type PhotoGroup = PhotoWithUrl & {
  bibNumbers: string[]
  tagCount: number
  tags: PhotoWithUrl[]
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

export type PhotoManagerQuery = {
  tab?: string
  batchId?: string
  reviewPage?: string
  galleryPage?: string
  rejectedPage?: string
}

/** Where the organizer is in the photo manager: tab, page of each tab, batch filter. */
export type PhotoManagerPosition = {
  eventId: string
  reviewPage: number
  galleryPage: number
  rejectedPage: number
  batchId: string | null
}

/** Everything the organizer's photo tabs show. Only the open tab's photos are read. */
export async function loadPhotoManager(
  supabase: Awaited<ReturnType<typeof createClient>>,
  id: string,
  query: PhotoManagerQuery
) {
  const requestedReviewPage = parsePage(query.reviewPage)
  const requestedGalleryPage = parsePage(query.galleryPage)
  const requestedRejectedPage = parsePage(query.rejectedPage)
  const selectedBatchId = query.batchId && query.batchId !== 'all' ? query.batchId : null

  const summary = await getEventPhotoSummary(supabase, id, selectedBatchId)

  const batchOptions = summary.batches.map((batch, index) => ({
    id: batch.id,
    count: batch.count,
    label: `Batch ${index + 1} - ${batch.id.slice(0, 8)}`,
  }))

  const stats = {
    photos: summary.stats.photos,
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
  let displayMapPromise: ReturnType<typeof createPhotoDisplayMap> | null = null
  const loadDisplayMap = () =>
    createPhotoDisplayMap(supabase, id, activeRows.map((photo) => photo.storage_path), 3600)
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

    // The other bibs below are on these same photos, so the links can load alongside.
    displayMapPromise = loadDisplayMap()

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
    displayMapPromise ?? loadDisplayMap(),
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

  const position: PhotoManagerPosition = { eventId: id, reviewPage, galleryPage, rejectedPage, batchId: selectedBatchId }

  return {
    activeTab,
    batchOptions,
    error: photosError,
    position,
    stats,
    galleryCount,
    rejectedCount,
    reviewPhotoGroups,
    galleryPhotos,
    rejectedPhotoGroups,
  }
}
