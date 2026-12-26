'use client'

import { CircleAlert, X } from "lucide-react"
import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { cancelRunnerRegistration } from '@/lib/actions/refunds'
import { Notice } from '@/components/app/notice'
import { Button } from '@/components/ui/button'

export function CancelRegistrationButton({
  eventId,
  isPaid = false,
}: {
  eventId: string
  isPaid?: boolean
}) {
  const router = useRouter()
  const [isPending, startTransition] = useTransition()
  const [showConfirm, setShowConfirm] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const handleCancel = () => {
    setError(null)
    startTransition(async () => {
      try {
        const res = await cancelRunnerRegistration(eventId)
        if (!res.ok) {
          setError(res.error)
          return
        }
        toast.success(res.message)
        setShowConfirm(false)
        router.refresh()
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Could not cancel registration.')
      }
    })
  }

  if (!showConfirm) {
    return (
      <Button
        variant="ghost"
        size="lg"
        onClick={() => {
          setError(null)
          setShowConfirm(true)
        }}
        className="w-full text-destructive hover:bg-destructive/10 hover:text-destructive dark:hover:bg-destructive/10"
      >
        <X aria-hidden="true" />
        Cancel registration
      </Button>
    )
  }

  return (
    <div className="flex flex-col gap-4 rounded-3xl bg-card p-5">
      <div className="text-center">
        <p className="font-semibold">Are you sure you want to cancel?</p>
        {isPaid && (
          <p className="mt-1 text-sm text-muted-foreground">
            Cancelling will issue a full refund through HitPay and withdraw your entry.
          </p>
        )}
      </div>
      {error && (
        <Notice tone="error" icon={CircleAlert} role="alert">
          {error}
        </Notice>
      )}
      <div className="grid grid-cols-2 gap-2">
        <Button variant="destructive" size="lg" onClick={handleCancel} disabled={isPending}>
          {isPending ? (isPaid ? 'Refunding...' : 'Canceling...') : 'Yes, cancel'}
        </Button>
        <Button
          variant="secondary"
          size="lg"
          onClick={() => {
            setError(null)
            setShowConfirm(false)
          }}
          disabled={isPending}
        >
          Keep it
        </Button>
      </div>
    </div>
  )
}
