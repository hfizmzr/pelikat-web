import { CircleCheck } from 'lucide-react'
import { EmptyState } from '@/components/app/empty-state'
import { PHOTO_CARD_GRID, PhotoPagination } from '@/components/events/photo-manager-parts'
import { PhotoPreviewDialog } from '@/components/events/photo-preview-dialog'
import { PhotoRestoreActions } from '@/components/events/photo-restore-actions'
import { REJECTED_PAGE_SIZE, type PhotoGroup, type PhotoManagerPosition } from '@/lib/photo-manager'

export function PhotoRejectedSection({
  photos,
  total,
  position,
}: {
  photos: PhotoGroup[]
  total: number
  position: PhotoManagerPosition
}) {
  return (
    <div className="space-y-4">
      {photos.length > 0 ? (
        <>
          <p className="text-sm text-muted-foreground">
            Runners can’t see these. Restore a photo to put its bibs back in the review queue.
          </p>
          <ul className={PHOTO_CARD_GRID}>
            {photos.map((photo) => (
              <li key={photo.id} className="overflow-hidden rounded-3xl bg-card">
                <PhotoPreviewDialog
                  src={photo.url}
                  alt={`Rejected photo for BIB ${photo.bib_number ?? 'unknown'}`}
                  title="Rejected photo preview"
                  description={photo.fileName}
                  thumbnailClassName="relative aspect-[4/3] w-full bg-accent"
                  thumbnailImageClassName="object-contain opacity-75"
                  sizes="(max-width: 640px) 100vw, 400px"
                />
                <div className="space-y-3 p-4">
                  <div>
                    <p className="text-sm text-muted-foreground">
                      Rejected {photo.bibNumbers.length === 1 ? 'bib' : 'bibs'}
                    </p>
                    <p className="font-mono text-lg leading-snug font-semibold wrap-break-word">
                      {photo.bibNumbers.join(', ') || 'Unknown'}
                    </p>
                  </div>
                  <PhotoRestoreActions eventId={position.eventId} storagePath={photo.storage_path ?? ''} />
                  <p className="truncate text-[13px] text-muted-foreground" title={photo.storage_path ?? undefined}>
                    {photo.fileName}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <EmptyState icon={CircleCheck} title="No rejected tags">
          Rejected tags will appear here for recovery.
        </EmptyState>
      )}
      <PhotoPagination
        position={position}
        tab="rejected"
        page={position.rejectedPage}
        total={total}
        pageSize={REJECTED_PAGE_SIZE}
      />
    </div>
  )
}
