'use client'

import { useId } from 'react'
import { Check, X } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  confirmReviewPhoto,
  discardReviewPhoto,
  type ReviewPhotoActionState,
} from '@/components/events/actions'
import { PhotoActionMessage, PhotoSubmitButton, usePhotoAction } from '@/components/events/photo-action'

interface PhotoReviewActionsProps {
  eventId: string
  photoTagId: string
  storagePath: string
  detectedBib: string | null
}

export function PhotoReviewActions({
  eventId,
  photoTagId,
  storagePath,
  detectedBib,
}: PhotoReviewActionsProps) {
  // Shown twice per photo (card and large view), so the tag id alone is not unique.
  const inputId = useId()
  const [confirmState, confirmAction] = usePhotoAction(confirmReviewPhoto)
  const [discardState, discardAction] = usePhotoAction(discardReviewPhoto)
  const latestState: ReviewPhotoActionState =
    confirmState.status !== 'idle' ? confirmState : discardState

  return (
    <div className="space-y-2">
      <div className="grid grid-cols-2 gap-2">
        <form action={confirmAction} className="contents">
          <input type="hidden" name="eventId" value={eventId} />
          <input type="hidden" name="photoTagId" value={photoTagId} />
          <input type="hidden" name="storagePath" value={storagePath} />
          <div className="col-span-2">
            <Label htmlFor={inputId} className="sr-only">
              Confirm or correct BIB
            </Label>
            <Input
              id={inputId}
              name="bibNumber"
              defaultValue={detectedBib ?? ''}
              placeholder="Enter BIB"
              autoComplete="off"
              className="bg-card font-mono"
            />
          </div>
          <PhotoSubmitButton className="w-full">
            <Check aria-hidden="true" />
            Confirm
          </PhotoSubmitButton>
        </form>

        <form action={discardAction}>
          <input type="hidden" name="eventId" value={eventId} />
          <input type="hidden" name="photoTagId" value={photoTagId} />
          <input type="hidden" name="storagePath" value={storagePath} />
          <PhotoSubmitButton variant="outline" className="w-full">
            <X aria-hidden="true" />
            Reject
          </PhotoSubmitButton>
        </form>
      </div>

      <PhotoActionMessage state={latestState} />
    </div>
  )
}
