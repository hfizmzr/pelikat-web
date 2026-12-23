'use client'

import { Loader2, RotateCcw } from 'lucide-react'
import { movePhotoTagToReview } from '@/components/events/actions'
import { PhotoActionMessage, PhotoSubmitButton, usePhotoAction } from '@/components/events/photo-action'

interface PhotoGalleryTagActionsProps {
  eventId: string
  photoTagId: string
}

export function PhotoGalleryTagActions({
  eventId,
  photoTagId,
}: PhotoGalleryTagActionsProps) {
  const [state, formAction] = usePhotoAction(movePhotoTagToReview)

  return (
    <form action={formAction} className="space-y-1">
      <input type="hidden" name="eventId" value={eventId} />
      <input type="hidden" name="photoTagId" value={photoTagId} />
      <PhotoSubmitButton
        variant="outline"
        className="w-full"
        pendingLabel={<><Loader2 aria-hidden="true" className="animate-spin" />Correct tag</>}
      >
        <RotateCcw aria-hidden="true" />
        Correct tag
      </PhotoSubmitButton>
      {state.status === 'error' && <PhotoActionMessage state={state} />}
    </form>
  )
}
