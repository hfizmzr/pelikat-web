'use client'

import { useEffect, useRef } from 'react'
import { ShoppingBag, TriangleAlert, UserRoundCheck, Users, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { REPC_METHOD_LABEL, type RepcPreview } from '@/lib/repc'

type Props = {
  preview: RepcPreview
  busy?: boolean
  onConfirm: () => void
  onRepresentative: () => void
  onCancel: () => void
}

/** Verify-then-confirm step after a QR scan or BIB search (Track 4): the kit is only marked
 * collected once staff choose who is collecting it. */
export function ScanConfirmCard({ preview, busy = false, onConfirm, onRepresentative, onCancel }: Props) {
  const collectedAt = preview.collectedAt
    ? new Date(preview.collectedAt).toLocaleString('en-MY', { timeZone: 'Asia/Kuala_Lumpur', dateStyle: 'medium', timeStyle: 'short' })
    : null

  // Bring the runner into view (the BIB box sits below this card on a phone)
  // and announce them, without putting the focus on a button.
  const cardRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    cardRef.current?.focus()
  }, [])

  return (
    <div
      ref={cardRef}
      tabIndex={-1}
      role="region"
      aria-label={`Check in ${preview.runnerName}`}
      className="space-y-4 rounded-lg border border-border bg-card p-4 outline-none"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-lg font-medium">{preview.runnerName}</p>
          <p className="text-sm text-muted-foreground">
            BIB #{preview.bibNumber}
            {preview.shirtSize ? ` · Shirt ${preview.shirtSize}` : ''}
          </p>
        </div>
        <Button type="button" variant="ghost" size="icon" onClick={onCancel} disabled={busy} aria-label="Cancel scan">
          <X className="h-4 w-4" />
        </Button>
      </div>

      {preview.alreadyCheckedIn ? (
        <div className="space-y-3">
          <div className="flex items-center gap-2 rounded-md bg-warning/10 p-3 text-sm text-warning">
            <TriangleAlert className="h-4 w-4 shrink-0" />
            <span>
              Already collected
              {preview.collectionMethod ? ` (${REPC_METHOD_LABEL[preview.collectionMethod].toLowerCase()})` : ''}
              {collectedAt ? ` on ${collectedAt}` : ''}.
            </span>
          </div>
          {preview.pendingMerch > 0 && (
            <Button type="button" onClick={onConfirm} disabled={busy} className="w-full">
              <ShoppingBag className="mr-2 h-4 w-4" />
              {busy ? 'Handing over merch…' : `Hand over merch (${preview.pendingMerch})`}
            </Button>
          )}
        </div>
      ) : (
        <>
          {preview.pendingMerch > 0 && (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <ShoppingBag className="h-4 w-4 shrink-0" />
              Has {preview.pendingMerch} merch {preview.pendingMerch === 1 ? 'order' : 'orders'} for pickup
            </p>
          )}
          {/* Side by side where both labels fit, stacked where they do not */}
          <div className="flex flex-wrap gap-2">
            <Button type="button" onClick={onConfirm} disabled={busy} className="grow">
              <UserRoundCheck className="mr-2 h-4 w-4" />
              {busy ? 'Checking in…' : 'Confirm check-in'}
            </Button>
            <Button type="button" variant="outline" onClick={onRepresentative} disabled={busy} className="grow">
              <Users className="mr-2 h-4 w-4" />
              Someone else is collecting
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            Use &quot;Someone else is collecting&quot; when the person in front of you is not{' '}
            <Badge variant="secondary" className="align-middle">{preview.runnerName}</Badge> and has no consent code.
          </p>
        </>
      )}
    </div>
  )
}
