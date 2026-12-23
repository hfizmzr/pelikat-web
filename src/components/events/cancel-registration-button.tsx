'use client'

import { X } from "lucide-react"
import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { cancelRegistration } from '@/components/events/actions'
import { Button } from '@/components/ui/button'

export function CancelRegistrationButton({ eventId }: { eventId: string }) {
  const router = useRouter()
  const [isPending, startTransition] = useTransition()
  const [showConfirm, setShowConfirm] = useState(false)

  const handleCancel = () => {
    startTransition(async () => {
      try {
        await cancelRegistration(eventId)
        router.refresh()
      } catch (e) {
        console.error(e)
      }
    })
  }

  if (!showConfirm) {
    return (
      <Button
        variant="ghost"
        size="lg"
        onClick={() => setShowConfirm(true)}
        className="w-full text-destructive hover:bg-destructive/10 hover:text-destructive dark:hover:bg-destructive/10"
      >
        <X aria-hidden="true" />
        Cancel registration
      </Button>
    )
  }

  return (
    <div className="flex flex-col gap-4 rounded-3xl bg-card p-5">
      <p className="text-center font-semibold">Are you sure you want to cancel?</p>
      <div className="grid grid-cols-2 gap-2">
        <Button variant="destructive" size="lg" onClick={handleCancel} disabled={isPending}>
          {isPending ? 'Canceling...' : 'Yes, cancel'}
        </Button>
        <Button variant="secondary" size="lg" onClick={() => setShowConfirm(false)} disabled={isPending}>
          Keep it
        </Button>
      </div>
    </div>
  )
}
