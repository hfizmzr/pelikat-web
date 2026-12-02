// Shared, framework-neutral helpers for the photo manager.
// Keep this module free of 'use client' so Server Components can call
// these helpers directly without crossing the RSC boundary.

export type PhotoTab = 'review' | 'gallery' | 'rejected'

export function buildPhotoManagerHref(
  eventId: string,
  tab: PhotoTab,
  reviewPage: number,
  galleryPage: number,
  rejectedPage: number,
  batchId: string | null
) {
  const params = new URLSearchParams({ tab })

  if (batchId) params.set('batchId', batchId)
  if (reviewPage > 1) params.set('reviewPage', String(reviewPage))
  if (galleryPage > 1) params.set('galleryPage', String(galleryPage))
  if (rejectedPage > 1) params.set('rejectedPage', String(rejectedPage))

  return `/organizer/events/${eventId}/photos?${params.toString()}`
}
