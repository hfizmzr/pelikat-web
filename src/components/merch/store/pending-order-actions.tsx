'use client'

import { CircleAlert, Lock, Timer, TimerOff } from "lucide-react"
import { useEffect, useState, useTransition } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import {
  cancelMerchCheckout,
  resumeLegacyMerchOrder,
  resumeMerchCheckout,
} from '@/components/merch/store-actions'
import { ReservationCountdown, useReservationTimer } from './reservation-countdown'
import { Notice } from '@/components/app/notice'

/**
 * Pay or cancel something still awaiting payment: a 098 checkout (one payment
 * for every organizer order in it), or a single order created before 098.
 */
export function PendingOrderActions({
  kind,
  id,
  expiresAt,
}: {
  kind: 'checkout' | 'order'
  id: string
  expiresAt: string | null
}) {
  const router = useRouter()
  const [error, setError] = useState<string | null>(null)
  const [isPending, startTransition] = useTransition()
  const { expired } = useReservationTimer(expiresAt)

  // HitPay can return the runner before the webhook confirms payment, and
  // the page read the status once server-side. While it is still pending,
  // keep asking the server (which asks HitPay) and re-render when it leaves
  // pending (same pattern as the runner payment page). The status is never
  // flipped locally, and the watch is capped at 10 tries × 3 s so it never
  // polls forever.
  useEffect(() => {
    let attempts = 0
    let inFlight = false
    const leaving = new AbortController()

    const check = async () => {
      if (inFlight) return
      if (attempts >= 10) {
        window.clearInterval(poll)
        return
      }
      attempts += 1
      inFlight = true
      const next = await fetch(`/api/merch/payment-status?kind=${kind}&id=${id}`, { signal: leaving.signal })
        .then((response) => response.json() as Promise<{ status: string | null }>)
        .then((body) => body.status)
        .catch(() => null) // the next try asks again
      inFlight = false
      if (!leaving.signal.aborted && next && next !== 'pending') {
        window.clearInterval(poll)
        router.refresh()
      }
    }
    const poll = window.setInterval(check, 3000)
    check()

    return () => {
      leaving.abort()
      window.clearInterval(poll)
    }
  }, [kind, id, router])

  function cancel() {
    setError(null)
    startTransition(async () => {
      const result = await cancelMerchCheckout(id)
      if (!result.ok) setError(result.error)
      router.refresh()
    })
  }

  if (expired) {
    return (
      <Notice tone="error" icon={TimerOff}>
        The reservation expired and the items were released.{' '}
        <Link href="/runner/merch" className="font-medium underline underline-offset-2">
          Check out again
        </Link>
        .
      </Notice>
    )
  }

  function resume() {
    setError(null)
    startTransition(async () => {
      const result = kind === 'checkout' ? await resumeMerchCheckout(id) : await resumeLegacyMerchOrder(id)
      if (!result.ok) {
        setError(result.error)
        return
      }
      // HitPay hosted checkout is off-app: full navigation.
      window.location.href = result.data.checkoutUrl
    })
  }

  return (
    <div className="flex flex-col gap-3">
      {expiresAt && (
        <Notice tone="warn" icon={Timer}>
          Items are held for you for <ReservationCountdown expiresAt={expiresAt} /> more.
        </Notice>
      )}
      {error && (
        <Notice tone="error" icon={CircleAlert}>
          {error}
        </Notice>
      )}
      <Button type="button" size="lg" onClick={resume} disabled={isPending} className="w-full">
        <Lock aria-hidden="true" />
        Continue to payment
      </Button>
      <Button type="button" variant="ghost" onClick={cancel} disabled={isPending} className="w-full">
        {isPending ? 'Cancelling…' : kind === 'checkout' ? 'Cancel checkout' : 'Cancel order'}
      </Button>
    </div>
  )
}
