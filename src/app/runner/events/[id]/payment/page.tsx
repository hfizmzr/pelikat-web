'use client'

import { CircleAlert, LoaderCircle, TriangleAlert } from "lucide-react"
import { useState, useTransition, useEffect, useCallback, useRef } from 'react'
import { useRouter, useParams } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { isConfirmedStatus } from '@/lib/registration-status'
import Link from 'next/link'
import { confirmFreeRegistration, createHitpayCheckout, getPaymentStatus } from '@/components/events/actions'
import { confirmDummyPayment } from '@/lib/actions/payments'
import { createCheckout, confirmPayment, getPaymentProvider } from '@/lib/payments/mock'
import { DetailRow } from '@/components/app/detail-row'
import { EmptyState } from '@/components/app/empty-state'
import { Notice } from '@/components/app/notice'
import { SectionCard } from '@/components/app/section-card'
import { TopBar } from '@/components/app/top-bar'
import { Button } from '@/components/ui/button'
import { StatusTag, statusLabel } from '@/components/ui/status-tag'
import DuitNowQrPanel from '@/components/payments/duitnow-qr-panel'
import {
  CreatingState,
  RedirectingState,
  AwaitingState,
  ConfirmedState,
  PaymentErrorState,
  StillConfirmingState,
  PayMethodCard,
} from '@/components/payments/checkout-states'
import PaymentLoading from './loading'

type HitpayPhase =
  | 'idle'
  | 'creating'
  | 'qr_display'
  | 'redirecting'
  | 'awaiting'
  | 'confirmed'
  | 'pending_still'
  | 'failed'
  | 'expired'

interface CheckoutIntent {
  checkoutUrl: string
  qrCode: string | null
  providerRequestId: string
}

// Gate: getPaymentProvider() from '@/lib/payments/mock' — the one shared
// client gate in the app (build-time NEXT_PUBLIC_PAYMENT_PROVIDER literal).

// Uses useParams() instead of React.use(params): the promise returned by
// Next 16 suspends the whole tree on first render, which breaks hydration
// recovery in low-trust embed contexts; useParams never suspends.
export default function PaymentPage() {
  const { id } = useParams<{ id: string }>()
  const router = useRouter()
  // Stable Supabase client instance. createClient() returns a NEW object on
  // every call; capturing it in state keeps effect deps referentially stable
  // and prevents effect ↔ re-render loops (e.g. same-value setBibNumber
  // in the confirmation effect).
  const [supabase] = useState(() => createClient())
  const [isPending, startTransition] = useTransition()
  const [error, setError] = useState<string | null>(null)
  const [phase, setPhase] = useState<HitpayPhase>('idle')
  const [checkout, setCheckout] = useState<CheckoutIntent | null>(null)
  const [failureReason, setFailureReason] = useState<string | null>(null)
  const [bibNumber, setBibNumber] = useState<string | null>(null)
  const [contact, setContact] = useState<{ email: string; name: string }>({ email: '', name: '' })
  const [registration, setRegistration] = useState<{
    id: string
    bib_number: string
    payment_status: string
    checked_in: boolean
    events: { name: string; event_date: string; location?: string; event_type?: string }
    race_categories: { name: string; price: number }
  } | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    ;(async () => {
      const { data: { user } } = await supabase.auth.getUser()

      const { data: profile } = await supabase
        .from('runner_profiles')
        .select('id, full_name')
        .eq('user_id', user?.id)
        .single()

      const { data: reg } = await supabase
        .from('registrations')
        .select('*, events(*), race_categories(*)')
        .eq('event_id', id)
        .eq('runner_id', profile?.id)
        .single()

      setRegistration(reg)
      setContact({ email: user?.email ?? '', name: profile?.full_name ?? '' })
      setLoading(false)
    })()
  }, [id, supabase])

  // ── HitPay: return from hosted checkout ───────────────────────
  // The gateway appends ?reference=&status= to the return URL. Those
  // values are NEVER trusted for state — their presence only means
  // "we came back from the hosted checkout", confirmation is driven
  // exclusively by Realtime/poll below.
  useEffect(() => {
    if (getPaymentProvider() !== 'hitpay') return
    const urlParams = new URLSearchParams(window.location.search)
    if (urlParams.has('reference') || urlParams.has('status')) {
      setPhase('awaiting')
    }
  }, [])

  // ── HitPay: hosted-checkout handoff ───────────────────────────
  const redirectedRef = useRef(false)

  const startCheckout = useCallback(async () => {
    if (!registration) return
    setError(null)
    setFailureReason(null)
    redirectedRef.current = false
    setPhase('creating')
    try {
      const res = await createHitpayCheckout({
        registrationId: registration.id,
        email: contact.email,
        name: contact.name,
      })
      if (res.ok) {
        if ('alreadyPaid' in res) {
          // ALREADY-PAD: registration is paid — render the confirmed state
          // (the BIB effect below fetches it from the registration row),
          // never a second checkout.
          setPhase('confirmed')
          return
        }
        setCheckout(res)
        setPhase(res.qrCode ? 'qr_display' : 'redirecting')
      } else {
        setFailureReason(res.error)
        setPhase('failed')
      }
    } catch (e) {
      setFailureReason(
        e instanceof Error ? e.message : 'Could not start the payment. Please try again.'
      )
      setPhase('failed')
    }
  }, [registration, contact])

  // ── HitPay: hosted-checkout handoff timer ─────────────────────
  useEffect(() => {
    if (phase !== 'redirecting' || !checkout?.checkoutUrl || redirectedRef.current) return
    redirectedRef.current = true
    const timer = setTimeout(() => {
      window.location.href = checkout.checkoutUrl
    }, 1200)
    return () => clearTimeout(timer)
  }, [phase, checkout])

  // ── HitPay: confirmation watcher (Realtime + poll fallback) ──
  // Active while the QR is on screen or we're awaiting confirmation.
  // payments.status is flipped by Django's webhook via confirm_payment.
  const watching = phase === 'qr_display' || phase === 'awaiting'
  const registrationId = registration?.id
  useEffect(() => {
    if (!watching || !registrationId || getPaymentProvider() !== 'hitpay') return
    const applyStatus = (status?: string | null) => {
      if (cancelled) return
      if (status === 'completed' || status === 'paid') {
        setPhase('confirmed')
      } else if (status === 'failed') {
        setFailureReason('The payment was not completed — no charge was made.')
        setPhase('failed')
      } else if (status === 'expired' || status === 'canceled') {
        setPhase('expired')
      }
    }

    let cancelled = false

    const channel = supabase
      .channel(`payment-status-${registrationId}`)
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'payments',
          filter: `registration_id=eq.${registrationId}`,
        },
        (payload) => {
          const next = payload.new as { status?: string } | null
          applyStatus(next?.status)
        }
      )
      .subscribe()

    const POLL_MS = 3000
    const MAX_WAIT_MS = 5 * 60 * 1000
    const startedAt = Date.now()
    const poll = setInterval(async () => {
      if (Date.now() - startedAt > MAX_WAIT_MS) {
        clearInterval(poll)
        // W-3-safe timeout: the checkout may still be settling at HitPay,
        // so the 5-minute cap must NEVER flip to expired/retry. One final
        // authoritative fetch decides the phase.
        try {
          const final = await getPaymentStatus(registrationId)
          if (!cancelled) {
            if (final?.status === 'completed' || final?.status === 'paid') {
              setPhase('confirmed')
            } else if (final?.status === 'failed') {
              setFailureReason('The payment was not completed — no charge was made.')
              setPhase('failed')
            } else if (final?.status === 'expired' || final?.status === 'canceled') {
              setPhase('expired')
            } else {
              setPhase('pending_still')
            }
          }
        } catch {
          if (!cancelled) setPhase('pending_still')
        }
        return
      }
      try {
        const status = await getPaymentStatus(registrationId)
        if (!cancelled) applyStatus(status?.status)
      } catch {
        // Transient network error — the next tick retries.
      }
    }, POLL_MS)

    return () => {
      cancelled = true
      clearInterval(poll)
      supabase.removeChannel(channel)
    }
  }, [watching, registrationId, supabase])

  // ── Confirmed: pull the assigned BIB from the registration row ─
  useEffect(() => {
    if (phase !== 'confirmed' || !registrationId) return
    let cancelled = false
    ;(async () => {
      const { data } = await supabase
        .from('registrations')
        .select('bib_number')
        .eq('id', registrationId)
        .single()
      if (!cancelled && data?.bib_number) setBibNumber(data.bib_number)
    })()
    return () => {
      cancelled = true
    }
  }, [phase, registrationId, supabase])

  // ── Focus management on state transitions ─────────────────────
  const stateRegionRef = useRef<HTMLDivElement>(null)
  const prevPhaseRef = useRef(phase)
  useEffect(() => {
    if (prevPhaseRef.current !== phase && getPaymentProvider() === 'hitpay') {
      stateRegionRef.current?.focus()
    }
    prevPhaseRef.current = phase
  }, [phase])

  const handleConfirmFree = () => {
    if (!registration) return
    setError(null)
    startTransition(async () => {
      const res = await confirmFreeRegistration(registration.id)
      if (!res.ok) {
        setError(res.error)
        return
      }
      setBibNumber(res.bibNumber)
      setRegistration((prev) =>
        prev ? { ...prev, bib_number: res.bibNumber ?? prev.bib_number, payment_status: res.paymentStatus } : prev
      )
      setPhase('confirmed')
      router.refresh()
    })
  }

  const handleMockPayment = () => {
    setError(null)
    startTransition(async () => {
      try {
        if (!registration) throw new Error('Registration not found')

        // Mock gateway flow (PAYMENT_PROVIDER=mock) — kept for tests
        // and local dev. confirm_dummy_payment then applies the DB
        // state (ownership check, pending→paid, audit) unchanged.
        const session = await createCheckout({
          amount: registration.race_categories?.price ?? 0,
          description: `Registration ${registration.bib_number} — ${registration.events?.name}`,
          referenceId: registration.id,
          metadata: { type: 'event_registration', bib_number: registration.bib_number },
        })
        await confirmPayment(session)

        await confirmDummyPayment(registration.id)
        setBibNumber(registration.bib_number ?? null)
        setPhase('confirmed')
        router.refresh()
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Payment failed')
      }
    })
  }

  if (loading) return <PaymentLoading />

  const topBar = <TopBar href={`/runner/events/${id}`} title="Payment" />

  if (!registration) {
    return (
      <div className="flex w-full flex-col">
        {topBar}
        <div className="px-5 pt-1 pb-6">
          <EmptyState
            icon={TriangleAlert}
            title="Registration not found"
            action={
              <Button asChild>
                <Link href={`/runner/events/${id}`}>Back to event</Link>
              </Button>
            }
          />
        </div>
      </div>
    )
  }

  const isHitpay = getPaymentProvider() === 'hitpay'
  const rawPrice = registration.race_categories?.price
  const isFreeCategory = rawPrice != null && Number(rawPrice) === 0
  const amount = rawPrice ?? 0

  return (
    <div className="flex w-full flex-col">
      {topBar}

      <div className="flex w-full flex-col gap-4 px-5 pt-1 pb-6">
        <div>
          <h2 className="text-[28px] leading-tight font-semibold tracking-tight text-balance">Complete registration</h2>
          <p className="mt-1 text-[15px] wrap-break-word text-muted-foreground">{registration.events?.name}</p>
        </div>

        <SectionCard title="Order summary">
          <dl className="flex flex-col gap-3 text-[15px]">
            <DetailRow label="Category">
              <span className="font-semibold">{registration.race_categories?.name}</span>
            </DetailRow>
            <DetailRow label="BIB">
              <span className="font-mono font-semibold">{registration.bib_number ?? 'TBA'}</span>
            </DetailRow>
            <DetailRow label="Status">
              <StatusTag status={registration.payment_status} />
            </DetailRow>
            <div className="mt-1 flex items-baseline justify-between gap-4 border-t border-border pt-4">
              <dt className="font-semibold">Total to pay</dt>
              <dd className="text-2xl font-semibold tabular-nums">{isFreeCategory ? 'Free (RM 0)' : `RM ${amount}`}</dd>
            </div>
          </dl>
        </SectionCard>

        {isFreeCategory ? (
          phase === 'confirmed' || isConfirmedStatus(registration.payment_status) ? (
            <ConfirmedState
              bibNumber={bibNumber ?? registration.bib_number}
              eventId={id}
              eventType={registration.events?.event_type}
              title="Registration confirmed"
              subtitle="No payment required. See you at the start line."
            />
          ) : registration.payment_status === 'pending' ? (
            <SectionCard
              title="Free category — no payment required"
              description="Confirm your free registration to receive your BIB and confirmation message."
            >
              {error && <Notice tone="error" icon={CircleAlert} role="alert">{error}</Notice>}
              <Button type="button" size="lg" onClick={handleConfirmFree} disabled={isPending} className="w-full">
                {isPending && <LoaderCircle className="animate-spin motion-reduce:animate-none" />}
                {isPending ? 'Confirming...' : 'Confirm free registration'}
              </Button>
            </SectionCard>
          ) : (
            <SectionCard
              title={`Registration ${statusLabel(registration.payment_status).toLowerCase()}`}
              description="This free registration cannot be confirmed from here."
            >
              <Button asChild variant="secondary" size="lg" className="w-full">
                <Link href={`/runner/events/${id}`}>Back to event</Link>
              </Button>
            </SectionCard>
          )
        ) : isHitpay ? (
          <div ref={stateRegionRef} tabIndex={-1} role="status" aria-live="polite" className="flex flex-col rounded-3xl outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50">
            {phase === 'idle' && <PayMethodCard amount={amount} onStart={startCheckout} />}
            {phase === 'creating' && <CreatingState />}

            {phase === 'qr_display' && checkout?.qrCode && (
              <DuitNowQrPanel
                payload={checkout.qrCode}
                amount={amount}
                eventName={registration.events?.name ?? ''}
                fallbackUrl={checkout.checkoutUrl}
                onPaid={() => setPhase('awaiting')}
              />
            )}
            {phase === 'qr_display' && !checkout?.qrCode && <RedirectingState checkoutUrl={checkout?.checkoutUrl} />}

            {phase === 'redirecting' && <RedirectingState checkoutUrl={checkout?.checkoutUrl} />}

            {phase === 'awaiting' && <AwaitingState />}

            {phase === 'confirmed' && <ConfirmedState bibNumber={bibNumber} eventId={id} eventType={registration.events?.event_type} />}

            {(phase === 'failed' || phase === 'expired') && (
              <PaymentErrorState kind={phase} reason={failureReason} onRetry={startCheckout} />
            )}

            {phase === 'pending_still' && <StillConfirmingState />}
          </div>
        ) : (
          <>
            {phase === 'confirmed' ? (
              <ConfirmedState bibNumber={bibNumber} eventId={id} eventType={registration.events?.event_type} />
            ) : (
              <SectionCard
                title="Mock gateway"
                description="This simulates a successful payment (PAYMENT_PROVIDER=mock). No real transaction occurs."
              >
                {error && <Notice tone="error" icon={CircleAlert} role="alert">{error}</Notice>}
                <Button size="lg" onClick={handleMockPayment} disabled={isPending} className="w-full">
                  {isPending && <LoaderCircle className="animate-spin motion-reduce:animate-none" />}
                  {isPending ? 'Processing...' : 'Confirm payment'}
                </Button>
              </SectionCard>
            )}
          </>
        )}
      </div>
    </div>
  )
}
