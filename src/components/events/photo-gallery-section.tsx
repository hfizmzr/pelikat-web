import { ImageIcon } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { StatusTag } from '@/components/ui/status-tag'
import { PhotoGalleryTagActions } from '@/components/events/photo-gallery-tag-actions'
import { EmptyState } from '@/components/app/empty-state'
import { PhotoPagination } from '@/components/events/photo-manager-parts'
import { PhotoPreviewDialog } from '@/components/events/photo-preview-dialog'
import { GALLERY_PAGE_SIZE, type PhotoManagerPosition, type PhotoWithUrl } from '@/lib/photo-manager'

export function PhotoGallerySection({
  photos,
  total,
  position,
}: {
  photos: PhotoWithUrl[]
  total: number
  position: PhotoManagerPosition
}) {
  return (
    <div className="space-y-4">
      {photos.length > 0 ? (
        <>
          <p className="text-sm text-muted-foreground">
            Runners can see these. If a bib is wrong, send the photo back to review.
          </p>
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(155px,1fr))] gap-3">
            {photos.map((photo) => (
              <li key={photo.id} className="flex flex-col overflow-hidden rounded-3xl bg-card">
                <PhotoPreviewDialog
                  src={photo.url}
                  alt={`BIB ${photo.bib_number ?? 'unknown'}`}
                  title="Gallery photo preview"
                  description={photo.fileName}
                  thumbnailClassName="relative aspect-square w-full bg-accent"
                  thumbnailImageClassName="object-cover"
                  sizes="(max-width: 640px) 50vw, 240px"
                />
                {/* Nothing is drawn over the photo, so the bib on it stays readable. */}
                <div className="flex flex-1 flex-col gap-2 p-3">
                  <div>
                    <p className="font-mono font-semibold wrap-break-word">{photo.bib_number || 'No bib'}</p>
                    <p className="text-sm text-muted-foreground wrap-break-word">
                      {photo.runner?.full_name || (photo.registration_id ? 'Matched registration' : 'Unmatched runner')}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <StatusTag status={photo.status} tone={photo.status === 'confirmed' ? 'success' : 'primary'} />
                    {/* Once a person confirmed the bib, the detector's score says nothing useful. */}
                    {photo.status === 'auto' && photo.confidence != null && (
                      <Badge variant="outline">{(photo.confidence * 100).toFixed(0)}% sure</Badge>
                    )}
                    {photo.ownerType && photo.ownerType !== 'organizer' && (
                      <Badge variant="outline" className="max-w-full shrink">
                        <span className="truncate">
                          {photo.ownerType === 'pelikat' ? 'Pelikat' : photo.ownerName ?? 'Third-party'}
                        </span>
                      </Badge>
                    )}
                  </div>
                  <div className="mt-auto pt-1">
                    <PhotoGalleryTagActions eventId={position.eventId} photoTagId={photo.id} />
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <EmptyState icon={ImageIcon} title="No photos ready for gallery yet">
          Auto-tagged and confirmed photos will appear here.
        </EmptyState>
      )}
      <PhotoPagination
        position={position}
        tab="gallery"
        page={position.galleryPage}
        total={total}
        pageSize={GALLERY_PAGE_SIZE}
      />
    </div>
  )
}
