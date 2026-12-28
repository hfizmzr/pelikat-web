import { CircleCheck } from 'lucide-react'
import { EmptyState } from '@/components/app/empty-state'
import { Badge } from '@/components/ui/badge'
import { StatusTag } from '@/components/ui/status-tag'
import { PhotoAddBibForm } from '@/components/events/photo-add-bib-form'
import {
  PHOTO_CARD_GRID,
  PhotoPagination,
  photoPageHref,
} from '@/components/events/photo-manager-parts'
import { PhotoPreviewDialog } from '@/components/events/photo-preview-dialog'
import { PhotoReviewActions } from '@/components/events/photo-review-actions'
import { REVIEW_PAGE_SIZE, type PhotoGroup, type PhotoManagerPosition, type PhotoWithUrl } from '@/lib/photo-manager'
import { ownerBadgeLabel } from '@/lib/photos'

/** A read bib that a person put back in the queue: a runner's "Not me", or the organizer. */
const wasSentBack = (tag: PhotoWithUrl) =>
  tag.status === 'review' && Boolean(tag.bib_number) && !tag.registration_id && Boolean(tag.reviewed_at)

function matchText(tag: PhotoWithUrl) {
  if (wasSentBack(tag)) return 'Sent back for review'
  if (tag.runner?.full_name) return tag.runner.full_name
  return tag.registration_id ? 'Matched registration' : 'No registration match found'
}

/** One detected bib: what it matched, and the buttons while it waits for review. */
function BibTag({ eventId, tag }: { eventId: string; tag: PhotoWithUrl }) {
  const waiting = tag.status === 'review'
  return (
    <li className="space-y-3 rounded-2xl bg-muted p-3.5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-mono text-lg leading-snug font-semibold wrap-break-word">{tag.bib_number || 'Unknown'}</p>
          <p className="text-sm wrap-break-word">{matchText(tag)}</p>
          {waiting && (
            <p className="text-[13px] text-muted-foreground">
              {tag.registration_id
                ? 'Ready for confirmation'
                : wasSentBack(tag)
                ? 'A runner or your team sent this back. Check the photo, then confirm, correct or reject the bib.'
                : 'Waiting for manual match or bib correction'}
            </p>
          )}
        </div>
        {waiting ? (
          tag.confidence != null && (
            <Badge variant="outline">{(tag.confidence * 100).toFixed(0)}% sure</Badge>
          )
        ) : (
          <StatusTag
            status={tag.status}
            tone={tag.status === 'discarded' ? 'destructive' : 'success'}
            className={tag.status === 'discarded' ? undefined : 'bg-card'}
          />
        )}
      </div>
      {waiting && (
        <PhotoReviewActions
          eventId={eventId}
          photoTagId={tag.id}
          storagePath={tag.storage_path ?? ''}
          detectedBib={tag.bib_number}
        />
      )}
    </li>
  )
}

/** Shown under the photo and again beside it in the large view. */
function ReviewDetails({ eventId, photo }: { eventId: string; photo: PhotoGroup }) {
  return (
    <div className="space-y-3">
      <ul aria-label="Detected BIBs" className="space-y-2">
        {photo.tags.map((tag) => (
          <BibTag key={tag.id} eventId={eventId} tag={tag} />
        ))}
      </ul>
      {photo.storage_path && <PhotoAddBibForm eventId={eventId} storagePath={photo.storage_path} />}
      <p className="truncate text-[13px] text-muted-foreground" title={photo.storage_path ?? undefined}>
        {photo.fileName}
      </p>
    </div>
  )
}

export function PhotoReviewSection({
  photos,
  total,
  position,
}: {
  photos: PhotoGroup[]
  total: number
  position: PhotoManagerPosition
}) {
  const { eventId, reviewPage } = position
  const triggerId = (photo: PhotoGroup | undefined) => (photo ? `review-photo-${photo.id}` : undefined)

  return (
    <div className="space-y-4">
      {photos.length > 0 ? (
        <>
          <p className="text-sm text-muted-foreground">Check the bib on each photo. A runner sees the photo once their bib is confirmed.</p>
          <ul className={PHOTO_CARD_GRID}>
            {photos.map((photo, index) => {
              const previous = photos[index - 1]
              const next = photos[index + 1]
              return (
                <li key={photo.id} className="overflow-hidden rounded-3xl bg-card">
                  <PhotoPreviewDialog
                    src={photo.url}
                    alt={`Review photo for BIB ${photo.bib_number ?? 'unknown'}`}
                    title="Review photo preview"
                    description={photo.fileName}
                    thumbnailClassName="relative aspect-[4/3] w-full bg-accent"
                    thumbnailImageClassName="object-contain"
                    sizes="(max-width: 640px) 100vw, 400px"
                    details={<ReviewDetails eventId={eventId} photo={photo} />}
                    triggerId={triggerId(photo)}
                    previousTriggerId={triggerId(previous)}
                    nextTriggerId={triggerId(next)}
                    previousHref={!previous && reviewPage > 1 ? photoPageHref(position, 'review', reviewPage - 1) : undefined}
                    nextHref={
                      !next && reviewPage * REVIEW_PAGE_SIZE < total
                        ? photoPageHref(position, 'review', reviewPage + 1)
                        : undefined
                    }
                  />
                  <div className="space-y-3 p-4">
                    {photo.ownerType && photo.ownerType !== 'organizer' && (
                      <Badge variant="outline" className="max-w-full shrink">
                        <span className="truncate">{ownerBadgeLabel(photo.ownerType, photo.ownerName)}</span>
                      </Badge>
                    )}
                    <ReviewDetails eventId={eventId} photo={photo} />
                  </div>
                </li>
              )
            })}
          </ul>
        </>
      ) : (
        <EmptyState icon={CircleCheck} title="No photos need review">
          Review items will appear here after auto tagging.
        </EmptyState>
      )}
      <PhotoPagination position={position} tab="review" page={reviewPage} total={total} pageSize={REVIEW_PAGE_SIZE} />
    </div>
  )
}
