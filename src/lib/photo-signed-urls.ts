import type { SupabaseClient } from '@supabase/supabase-js'

export const SIGNED_URL_BATCH_SIZE = 50
export const RACE_PHOTOS_BUCKET = 'race-photos'

export type EventPhotoStats = {
  /** Uploaded photos. One photo can carry several bib tags; the counts below are tags. */
  photos: number
  total: number
  auto: number
  review: number
  confirmed: number
  discarded: number
}

export type EventPhotoBatchSummary = {
  id: string
  count: number
  createdAt: string | null
}

export type EventPhotoSummaryResult = {
  stats: EventPhotoStats
  galleryCount: number
  rejectedCount: number
  batches: EventPhotoBatchSummary[]
  error: { message: string; code?: string } | null
}

/** Split an array into fixed-size chunks for bounded Supabase/PostgREST requests. */
export function chunkArray<T>(items: readonly T[], size: number): T[][] {
  if (items.length === 0 || size <= 0) return []

  const chunks: T[][] = []
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size))
  }
  return chunks
}

/**
 * Batch-sign deduplicated storage paths in chunks of SIGNED_URL_BATCH_SIZE.
 * Never throws so individual storage errors degrade to missing thumbnails instead of crashing SSR.
 */
export async function createSignedPhotoUrlMap(
  supabase: SupabaseClient,
  storagePaths: (string | null | undefined)[],
  expiresInSeconds = 3600,
  bucket = RACE_PHOTOS_BUCKET
): Promise<Map<string, string>> {
  const uniquePaths = Array.from(
    new Set(
      storagePaths
        .map((path) => (typeof path === 'string' ? path.trim() : ''))
        .filter((path) => path.length > 0)
    )
  )

  const urlMap = new Map<string, string>()
  if (uniquePaths.length === 0) return urlMap

  const storage = supabase.storage.from(bucket)
  const chunks = chunkArray(uniquePaths, SIGNED_URL_BATCH_SIZE)

  const results = await Promise.all(
    chunks.map(async (chunk) => {
      try {
        const { data, error } = await storage.createSignedUrls(chunk, expiresInSeconds)
        if (error) {
          console.error('Failed to create signed photo URL batch:', error.message)
          return []
        }
        return data ?? []
      } catch (err) {
        console.error('Unexpected error creating signed photo URL batch:', err)
        return []
      }
    })
  )

  for (const entries of results) {
    for (const item of entries) {
      if (item.path && item.signedUrl && !item.error) {
        urlMap.set(item.path, item.signedUrl)
      }
    }
  }

  return urlMap
}

function isMissingSummaryRpcError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false
  if (error.code === 'PGRST202' || error.code === '42883') return true
  const msg = error.message?.toLowerCase() ?? ''
  return msg.includes('get_event_photo_summary') && (msg.includes('not found') || msg.includes('does not exist'))
}

function toInt(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(n) && n >= 0 ? Math.trunc(n) : 0
}

/**
 * Fetch event photo status counts and batch filter options in one RPC call.
 * Falls back to direct count/batch queries if migration 095 has not been applied yet.
 */
export async function getEventPhotoSummary(
  supabase: SupabaseClient,
  eventId: string,
  selectedBatchId: string | null
): Promise<EventPhotoSummaryResult> {
  const { data: rpcData, error: rpcError } = await supabase.rpc('get_event_photo_summary', {
    p_event_id: eventId,
    p_batch_id: selectedBatchId,
  })

  if (!rpcError && rpcData && typeof rpcData === 'object') {
    const payload = rpcData as {
      photos?: unknown
      total?: unknown
      auto?: unknown
      review?: unknown
      confirmed?: unknown
      discarded?: unknown
      batches?: Array<{ id?: unknown; count?: unknown; created_at?: unknown }> | null
    }
    const stats: EventPhotoStats = {
      // Before migration 112 the RPC has no photo count, only tags.
      photos: toInt(payload.photos ?? payload.total),
      total: toInt(payload.total),
      auto: toInt(payload.auto),
      review: toInt(payload.review),
      confirmed: toInt(payload.confirmed),
      discarded: toInt(payload.discarded),
    }
    const batches: EventPhotoBatchSummary[] = Array.isArray(payload.batches)
      ? payload.batches
          .filter((b): b is { id: string; count?: unknown; created_at?: unknown } => typeof b?.id === 'string' && b.id.length > 0)
          .map((b) => ({
            id: b.id,
            count: toInt(b.count),
            createdAt: typeof b.created_at === 'string' ? b.created_at : null,
          }))
      : []

    return {
      stats,
      galleryCount: stats.auto + stats.confirmed,
      rejectedCount: stats.discarded,
      batches,
      error: null,
    }
  }

  if (rpcError && !isMissingSummaryRpcError(rpcError)) {
    return {
      stats: { photos: 0, total: 0, auto: 0, review: 0, confirmed: 0, discarded: 0 },
      galleryCount: 0,
      rejectedCount: 0,
      batches: [],
      error: { message: rpcError.message, code: rpcError.code },
    }
  }

  // Fallback before migration 095 is applied: 5 count queries + bounded batch scan.
  const countPhotoTags = (status?: string) => {
    let query = supabase
      .from('photo_tags')
      .select('id', { count: 'exact', head: true })
      .eq('event_id', eventId)
    if (status) {
      query = query.eq('status', status)
    }
    if (selectedBatchId) {
      query = query.eq('batch_id', selectedBatchId)
    }
    return query
  }

  const [
    batchRowsResult,
    totalCountResult,
    autoCountResult,
    reviewCountResult,
    confirmedCountResult,
    discardedCountResult,
  ] = await Promise.all([
    supabase
      .from('photo_tags')
      .select('batch_id, created_at')
      .eq('event_id', eventId)
      .not('batch_id', 'is', null)
      .order('created_at', { ascending: false })
      .limit(1000),
    countPhotoTags(),
    countPhotoTags('auto'),
    countPhotoTags('review'),
    countPhotoTags('confirmed'),
    countPhotoTags('discarded'),
  ])

  const batchMap = new Map<string, EventPhotoBatchSummary>()
  for (const row of batchRowsResult.data ?? []) {
    if (!row.batch_id) continue
    const current = batchMap.get(row.batch_id)
    if (current) {
      current.count += 1
    } else {
      batchMap.set(row.batch_id, {
        id: row.batch_id,
        count: 1,
        createdAt: row.created_at ?? null,
      })
    }
  }

  const stats: EventPhotoStats = {
    photos: totalCountResult.count ?? 0,
    total: totalCountResult.count ?? 0,
    auto: autoCountResult.count ?? 0,
    review: reviewCountResult.count ?? 0,
    confirmed: confirmedCountResult.count ?? 0,
    discarded: discardedCountResult.count ?? 0,
  }

  const firstError =
    totalCountResult.error ??
    autoCountResult.error ??
    reviewCountResult.error ??
    confirmedCountResult.error ??
    discardedCountResult.error ??
    batchRowsResult.error ??
    null

  return {
    stats,
    galleryCount: stats.auto + stats.confirmed,
    rejectedCount: stats.discarded,
    batches: Array.from(batchMap.values()),
    error: firstError ? { message: firstError.message, code: firstError.code } : null,
  }
}

export const WATERMARKED_PHOTOS_BUCKET = 'race-photos-watermarked'

/**
 * Signed links of watermarked copies. A new link for every page view would
 * download and resize every thumbnail again, so each is signed for twice the
 * asked time and reused for the first half: what a page gets always has at
 * least `expiresInSeconds` left. Only
 * watermarked copies: whoever may read the photo's row may see that copy,
 * while originals are signed under the caller's own storage rules every time.
 */
const watermarkedLinks = new Map<string, { url: string; reuseUntil: number }>()
const MAX_WATERMARKED_LINKS = 5000

async function watermarkedPhotoUrls(
  supabase: SupabaseClient,
  paths: string[],
  expiresInSeconds: number
): Promise<Map<string, string>> {
  const now = Date.now()
  const urls = new Map<string, string>()
  for (const path of paths) {
    const link = watermarkedLinks.get(path)
    if (link && link.reuseUntil > now) urls.set(path, link.url)
  }

  const missing = paths.filter((path) => !urls.has(path))
  const signed = await createSignedPhotoUrlMap(supabase, missing, expiresInSeconds * 2, WATERMARKED_PHOTOS_BUCKET)
  if (watermarkedLinks.size + signed.size > MAX_WATERMARKED_LINKS) watermarkedLinks.clear()
  for (const [path, url] of signed) {
    urls.set(path, url)
    watermarkedLinks.set(path, { url, reuseUntil: now + expiresInSeconds * 1000 })
  }
  return urls
}

export type PhotoDisplay = {
  url: string | null
  ownerType: 'organizer' | 'pelikat' | 'third_party' | null
  ownerName: string | null
  watermarked: boolean
}

type EventPhotoRow = {
  storage_path: string
  owner_type: 'organizer' | 'pelikat' | 'third_party'
  owner_name: string | null
  watermark_status: 'pending' | 'ready' | 'failed'
  watermarked_path: string | null
  original_path: string | null
}

/**
 * Track 5 (migration 100): organizer/admin thumbnails. A photo with a ready
 * watermarked copy shows that copy; otherwise the caller's own upload falls
 * back to the original (organizer and third-party photos the organizer
 * uploaded). Pelikat-owned photos show nothing until their watermark is
 * ready — the organizer can't read an admin's upload folder anyway.
 * Keyed by photo_tags.storage_path. Never throws.
 */
export async function createPhotoDisplayMap(
  supabase: SupabaseClient,
  eventId: string,
  storagePaths: (string | null | undefined)[],
  expiresInSeconds = 3600
): Promise<Map<string, PhotoDisplay>> {
  const paths = Array.from(new Set(storagePaths.filter((p): p is string => Boolean(p))))
  const out = new Map<string, PhotoDisplay>()
  if (paths.length === 0) return out

  const results = await Promise.all(
    chunkArray(paths, 100).map((chunk) =>
      supabase
        .from('event_photos')
        .select('storage_path, owner_type, owner_name, watermark_status, watermarked_path, original_path')
        .eq('event_id', eventId)
        .in('storage_path', chunk)
    )
  )
  const rows = new Map<string, EventPhotoRow>()
  for (const result of results) {
    if (result.error) console.error('Failed to load event photos:', result.error.message)
    for (const row of (result.data ?? []) as EventPhotoRow[]) rows.set(row.storage_path, row)
  }

  const watermarkedPaths: string[] = []
  const originalPaths: string[] = []
  for (const path of paths) {
    const row = rows.get(path)
    if (row?.watermark_status === 'ready' && row.watermarked_path) watermarkedPaths.push(row.watermarked_path)
    else if (!row) originalPaths.push(path) // legacy tag without a photo row yet
    else if (row.owner_type !== 'pelikat' && row.original_path) originalPaths.push(row.original_path)
  }

  const [watermarkedUrls, originalUrls] = await Promise.all([
    watermarkedPhotoUrls(supabase, watermarkedPaths, expiresInSeconds),
    createSignedPhotoUrlMap(supabase, originalPaths, expiresInSeconds, RACE_PHOTOS_BUCKET),
  ])

  for (const path of paths) {
    const row = rows.get(path)
    const ready = row?.watermark_status === 'ready' && row.watermarked_path
    out.set(path, {
      url: ready
        ? watermarkedUrls.get(row.watermarked_path as string) ?? null
        : row
          ? row.original_path && row.owner_type !== 'pelikat'
            ? originalUrls.get(row.original_path) ?? null
            : null
          : originalUrls.get(path) ?? null,
      ownerType: row?.owner_type ?? null,
      ownerName: row?.owner_name ?? null,
      watermarked: Boolean(ready),
    })
  }
  return out
}
