'use client'

import { useState } from 'react'
import { Eye } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'

/** Representative face + IC photos, decrypted on request. Each open is audited. */
export function ProofViewerDialog({
  collectionId,
  representativeName,
  runnerName,
}: {
  collectionId: string
  representativeName: string
  runnerName: string
}) {
  const [open, setOpen] = useState(false)
  const [failed, setFailed] = useState<Record<string, boolean>>({})

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm">
          <Eye className="mr-2 h-4 w-4" />
          View proof
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{representativeName}</DialogTitle>
          <DialogDescription>
            Collected the race kit for {runnerName}. Viewing is logged; photos are deleted 30 days after the event.
          </DialogDescription>
        </DialogHeader>
        {open && (
          <div className="grid gap-4 sm:grid-cols-2">
            {(['face', 'ic'] as const).map((kind) => (
              <figure key={kind} className="space-y-2">
                {failed[kind] ? (
                  <div className="flex h-64 items-center justify-center rounded-md border border-border text-sm text-muted-foreground">
                    Photo could not be loaded
                  </div>
                ) : (
                  // eslint-disable-next-line @next/next/no-img-element -- private, no-store image from our own route
                  <img
                    src={`/api/repc/proofs/${collectionId}/${kind}`}
                    alt={kind === 'face' ? `Face of ${representativeName}` : `IC of ${representativeName}`}
                    className="h-64 w-full rounded-md border border-border object-contain"
                    referrerPolicy="no-referrer"
                    onError={() => setFailed((prev) => ({ ...prev, [kind]: true }))}
                  />
                )}
                <figcaption className="text-xs text-muted-foreground">{kind === 'face' ? 'Face' : 'IC'}</figcaption>
              </figure>
            ))}
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
