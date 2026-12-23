'use client'

import { useEffect, useId, useRef, useState } from 'react'
import { Plus, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { addManualPhotoTag } from '@/components/events/actions'
import { PhotoActionMessage, PhotoSubmitButton, usePhotoAction } from '@/components/events/photo-action'

interface PhotoAddBibFormProps {
  eventId: string
  storagePath: string
}

/** Lets an organizer tag a BIB the detector missed on this photo. */
export function PhotoAddBibForm({ eventId, storagePath }: PhotoAddBibFormProps) {
  const [open, setOpen] = useState(false)
  const [state, formAction] = usePhotoAction(addManualPhotoTag)
  const formRef = useRef<HTMLFormElement>(null)
  const inputId = useId()

  useEffect(() => {
    if (state.status === 'success') formRef.current?.reset()
  }, [state])

  if (!open) {
    return (
      <div className="space-y-1">
        <Button type="button" size="sm" variant="ghost" className="w-full" onClick={() => setOpen(true)}>
          <Plus aria-hidden="true" />
          Add another BIB
        </Button>
        {state.status === 'success' && <PhotoActionMessage state={state} />}
      </div>
    )
  }

  return (
    <div className="space-y-2 rounded-2xl bg-muted p-3.5">
      <div className="flex items-center justify-between gap-2">
        <Label htmlFor={inputId}>Add a BIB the detector missed</Label>
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          className="-my-2 -mr-2"
          aria-label="Cancel adding BIB"
          onClick={() => setOpen(false)}
        >
          <X aria-hidden="true" />
        </Button>
      </div>
      <form ref={formRef} action={formAction} className="flex gap-2">
        <input type="hidden" name="eventId" value={eventId} />
        <input type="hidden" name="storagePath" value={storagePath} />
        <Input
          id={inputId}
          name="bibNumber"
          placeholder="Enter BIB"
          autoComplete="off"
          className="min-w-0 flex-1 bg-card font-mono"
          autoFocus
          required
        />
        <PhotoSubmitButton className="h-11">
          <Plus aria-hidden="true" />
          Add
        </PhotoSubmitButton>
      </form>
      <PhotoActionMessage state={state} />
    </div>
  )
}
