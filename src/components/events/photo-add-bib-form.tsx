'use client'

import { useEffect, useRef, useState } from 'react'
import { Plus, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { addManualPhotoTag } from '@/components/events/actions'
import { PhotoSubmitButton, usePhotoAction } from '@/components/events/photo-action'

interface PhotoAddBibFormProps {
  eventId: string
  storagePath: string
}

/** Lets an organizer tag a BIB the detector missed on this photo. */
export function PhotoAddBibForm({ eventId, storagePath }: PhotoAddBibFormProps) {
  const [open, setOpen] = useState(false)
  const [state, formAction] = usePhotoAction(addManualPhotoTag)
  const formRef = useRef<HTMLFormElement>(null)
  const inputId = `add-bib-${storagePath}`

  useEffect(() => {
    if (state.status === 'success') formRef.current?.reset()
  }, [state])

  if (!open) {
    return (
      <div className="space-y-1">
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="w-full border-dashed"
          onClick={() => setOpen(true)}
        >
          <Plus className="h-4 w-4" />
          Add another BIB
        </Button>
        {state.status === 'success' && state.message && (
          <p className="text-xs text-success">{state.message}</p>
        )}
      </div>
    )
  }

  return (
    <div className="space-y-2 rounded-md border border-dashed border-border p-3">
      <div className="flex items-center justify-between gap-2">
        <Label htmlFor={inputId} className="text-xs font-medium text-muted-foreground">
          Add a BIB the detector missed
        </Label>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="h-6 w-6"
          aria-label="Cancel adding BIB"
          onClick={() => setOpen(false)}
        >
          <X className="h-3.5 w-3.5" />
        </Button>
      </div>
      <form ref={formRef} action={formAction} className="grid gap-2 md:grid-cols-[1fr_auto]">
        <input type="hidden" name="eventId" value={eventId} />
        <input type="hidden" name="storagePath" value={storagePath} />
        <Input
          id={inputId}
          name="bibNumber"
          placeholder="Enter BIB"
          className="h-9"
          autoFocus
          required
        />
        <PhotoSubmitButton>
          <Plus className="h-4 w-4" />
          Add
        </PhotoSubmitButton>
      </form>
      {state.message && (
        <p className={state.status === 'error' ? 'text-xs text-destructive' : 'text-xs text-success'}>
          {state.message}
        </p>
      )}
    </div>
  )
}
