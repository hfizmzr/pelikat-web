'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { CircleAlert, LoaderCircle, RotateCcw } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { DetailRow } from '@/components/app/detail-row'
import { Notice } from '@/components/app/notice'

const NONREFUNDABLE_RAILS = new Set(['duitnow', 'atome', 'wechat_pay', 'atome_qr'])

function formatRM(value: number) {
  return `RM ${Number(value || 0).toLocaleString('en-MY', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`
}

export function RefundPaymentButton({
  providerRequestId,
  description,
  amount,
  paymentRail,
  refundBlockedReason,
  onRefunded,
}: {
  providerRequestId: string
  description: string
  amount: number
  paymentRail?: string | null
  refundBlockedReason?: string | null
  onRefunded?: () => void
}) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const rail = paymentRail?.toLowerCase() ?? ''
  const isManualRail = NONREFUNDABLE_RAILS.has(rail) || refundBlockedReason === 'manual_disbursement'

  const handleConfirm = async () => {
    setError(null)
    setSubmitting(true)
    try {
      const res = await fetch('/api/payments/refund', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider_request_id: providerRequestId }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        const message =
          json?.refund_blocked_reason === 'manual_disbursement'
            ? 'This payment method requires a manual bank refund outside HitPay.'
            : json?.error || 'Could not process refund.'
        setError(message)
        return
      }
      toast.success(`Full refund of ${formatRM(amount)} initiated via HitPay.`)
      setOpen(false)
      if (onRefunded) onRefunded()
      else router.refresh()
    } catch {
      setError('Network error while contacting payment service.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => {
          setError(null)
          setOpen(true)
        }}
      >
        <RotateCcw aria-hidden="true" className="size-3.5" />
        Refund
      </Button>

      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!next && !submitting) setOpen(false)
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Issue full refund</DialogTitle>
            <DialogDescription>
              This sends a full refund request directly to HitPay and updates the linked registration,
              merch order, or photo unlock.
            </DialogDescription>
          </DialogHeader>

          <dl className="flex flex-col gap-2 rounded-2xl bg-muted p-4 text-sm">
            <DetailRow label="Payment">
              <span className="font-medium wrap-anywhere">{description}</span>
            </DetailRow>
            <DetailRow label="Refund amount">
              <span className="font-semibold tabular-nums">{formatRM(amount)}</span>
            </DetailRow>
            <DetailRow label="Payment rail">
              <span>{paymentRail || 'Unknown'}</span>
            </DetailRow>
          </dl>

          {isManualRail && (
            <Notice tone="warn" icon={CircleAlert}>
              This payment rail ({paymentRail || 'manual'}) does not support automatic HitPay API
              refunds. Submitting will mark it for manual refund disbursement.
            </Notice>
          )}

          {error && (
            <Notice tone="error" icon={CircleAlert} role="alert">
              {error}
            </Notice>
          )}

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setOpen(false)}
              disabled={submitting}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={handleConfirm}
              disabled={submitting}
            >
              {submitting && <LoaderCircle aria-hidden="true" className="animate-spin" />}
              Confirm full refund
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
