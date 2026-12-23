'use client'

import { useEffect, useRef } from 'react'
import { Shirt, ShoppingBag, TriangleAlert, UserRoundCheck, Users, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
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
      className="scroll-mt-20 space-y-4 rounded-3xl bg-muted p-4 outline-none sm:p-5"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[40px] leading-none font-bold tracking-tight break-words tabular-nums">{preview.bibNumber}</p>
          <p className="mt-2 text-[22px] leading-snug font-semibold">{preview.runnerName}</p>
        </div>
        <Button type="button" variant="ghost" size="icon" onClick={onCancel} disabled={busy} aria-label="Cancel scan">
          <X className="h-4 w-4" />
        </Button>
      </div>

      {preview.shirtSize && (
        <p className="inline-flex min-h-12 items-center gap-2.5 rounded-2xl bg-card px-4 text-lg font-semibold">
          <Shirt className="size-5" aria-hidden="true" />
          Shirt {preview.shirtSize}
        </p>
      )}

      {preview.alreadyCheckedIn ? (
        <div className="space-y-3">
          <div className="flex items-center gap-3 rounded-2xl bg-attention p-4 text-[15px] font-medium text-attention-foreground">
            <TriangleAlert className="size-5 shrink-0" aria-hidden="true" />
            <span>
              Already collected
              {preview.collectionMethod ? ` (${REPC_METHOD_LABEL[preview.collectionMethod].toLowerCase()})` : ''}
              {collectedAt ? ` on ${collectedAt}` : ''}.
            </span>
          </div>
          {preview.pendingMerch > 0 && (
            <Button type="button" size="lg" onClick={onConfirm} disabled={busy} className="min-h-14 w-full text-base">
              <ShoppingBag />
              {busy ? 'Handing over merch…' : `Hand over merch (${preview.pendingMerch})`}
            </Button>
          )}
        </div>
      ) : (
        <>
          {preview.pendingMerch > 0 && (
            <p className="flex items-center gap-2 text-[15px]">
              <ShoppingBag className="size-5 shrink-0" aria-hidden="true" />
              Has {preview.pendingMerch} merch {preview.pendingMerch === 1 ? 'order' : 'orders'} for pickup
            </p>
          )}
          {/* Side by side where both labels fit, stacked where they do not */}
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="lg" onClick={onConfirm} disabled={busy} className="min-h-14 grow text-base max-sm:has-[>svg]:px-3">
              <UserRoundCheck />
              {busy ? 'Checking in…' : 'Confirm check-in'}
            </Button>
            <Button type="button" size="lg" variant="outline" onClick={onRepresentative} disabled={busy} className="min-h-14 grow text-base max-sm:has-[>svg]:px-3">
              <Users />
              Someone else is collecting
            </Button>
          </div>
          <p className="text-[13px] text-muted-foreground">
            Use &quot;Someone else is collecting&quot; when the person in front of you is not {preview.runnerName} and has no
            consent code.
          </p>
        </>
      )}
    </div>
  )
}
