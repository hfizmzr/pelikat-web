'use client'

import { Loader2, RotateCcw } from 'lucide-react'
import { restoreRejectedPhoto } from '@/components/events/actions'
import { PhotoActionMessage, PhotoSubmitButton, usePhotoAction } from '@/components/events/photo-action'

interface PhotoRestoreActionsProps {
  eventId: string
  storagePath: string
}

export function PhotoRestoreActions({
  eventId,
  storagePath,
}: PhotoRestoreActionsProps) {
  const [state, action] = usePhotoAction(restoreRejectedPhoto)

  return (
    <form action={action} className="space-y-2">
      <input type="hidden" name="eventId" value={eventId} />
      <input type="hidden" name="storagePath" value={storagePath} />
      <PhotoSubmitButton
        variant="secondary"
        className="w-full"
        pendingLabel={<><Loader2 aria-hidden="true" className="animate-spin" />Restore to review</>}
      >
        <RotateCcw aria-hidden="true" />
        Restore to review
      </PhotoSubmitButton>
      <PhotoActionMessage state={state} />
    </form>
  )
}
