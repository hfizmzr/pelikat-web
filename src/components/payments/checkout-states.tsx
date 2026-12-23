'use client'

import { CircleAlert, CircleCheck, Hourglass, LoaderCircle, ShieldCheck, type LucideIcon } from 'lucide-react'
import Link from 'next/link'
import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

// ── Checkout state cards ────────────────────────────────────────
// One visual shell for every payment state so switching between
// creating → qr → awaiting → confirmed/failed never shifts layout.
// Mobile-first: every interactive element is ≥44px tall (Button lg, h-12).

const TONES = {
  busy: 'bg-secondary text-secondary-foreground',
  neutral: 'bg-muted text-muted-foreground',
  success: 'bg-success/12 text-success',
  error: 'bg-destructive/10 text-destructive',
}

function StateCard({
  icon: Icon,
  tone,
  title,
  text,
  children,
}: {
  icon: LucideIcon
  tone: keyof typeof TONES
  title: string
  text: ReactNode
  children?: ReactNode
}) {
  return (
    <section className="flex min-h-[200px] flex-col items-center justify-center gap-4 rounded-3xl bg-card p-5 text-center">
      <span aria-hidden="true" className={cn('flex size-14 items-center justify-center rounded-full', TONES[tone])}>
        <Icon className={cn('size-7', tone === 'busy' && 'animate-spin motion-reduce:animate-none')} />
      </span>
      <div>
        <h3 className="text-lg leading-snug font-semibold text-balance">{title}</h3>
        <p className="mt-1 text-[15px] text-pretty text-muted-foreground">{text}</p>
      </div>
      {children}
    </section>
  )
}

/** Provider session is being created. Spinner only — no layout shift. */
export function CreatingState() {
  return (
    <StateCard icon={LoaderCircle} tone="busy" title="Preparing your payment…" text="Setting up a secure DuitNow session." />
  )
}

/** Handing off to the HitPay hosted checkout (FPX / e-wallet). */
export function RedirectingState({ checkoutUrl }: { checkoutUrl?: string | null }) {
  return (
    <StateCard
      icon={LoaderCircle}
      tone="busy"
      title="Redirecting to secure checkout…"
      text="FPX online banking and e-wallets open in HitPay's secure window. You'll come back here automatically."
    >
      {checkoutUrl && (
        <Button asChild variant="secondary" size="lg">
          <a href={checkoutUrl}>Not redirected? Tap here</a>
        </Button>
      )}
    </StateCard>
  )
}

/** Back from hosted checkout / QR scanned — confirmation is pending. */
export function AwaitingState() {
  return (
    <StateCard
      icon={LoaderCircle}
      tone="busy"
      title="Confirming your payment…"
      text="Keep this page open — we're checking with your bank. This usually takes a few seconds."
    />
  )
}

/** Payment confirmed. BIB comes from the registration row, never the URL.
 *  Virtual events have no physical BIB: the primary CTA returns to the
 *  event page instead of the BIB view. */
export function ConfirmedState({
  bibNumber,
  eventId,
  eventType,
  title = 'Payment successful',
  subtitle = 'Your registration is confirmed. See you at the start line.',
}: {
  bibNumber: string | null
  eventId: string
  eventType?: string | null
  title?: string
  subtitle?: string
}) {
  const isVirtual = eventType === 'virtual'
  return (
    <StateCard icon={CircleCheck} tone="success" title={title} text={subtitle}>
      {bibNumber && !isVirtual && (
        <div className="flex w-full items-center justify-between gap-4 rounded-2xl bg-muted px-4 py-3">
          <span className="text-sm text-muted-foreground">Your BIB</span>
          <span className="font-mono text-2xl font-bold">{bibNumber}</span>
        </div>
      )}
      {isVirtual ? (
        <Button asChild size="lg" className="w-full">
          <Link href={`/runner/events/${eventId}`}>Back to event</Link>
        </Button>
      ) : (
        <div className="flex w-full flex-col gap-1">
          <Button asChild size="lg" className="w-full">
            <Link href={`/runner/events/${eventId}/bib`}>View digital BIB</Link>
          </Button>
          <Button asChild variant="ghost" size="lg" className="w-full">
            <Link href={`/runner/events/${eventId}`}>Back to event</Link>
          </Button>
        </div>
      )}
    </StateCard>
  )
}

/** failed | expired — clear reason, prominent retry that starts a NEW attempt. */
export function PaymentErrorState({
  kind,
  reason,
  onRetry,
}: {
  kind: 'failed' | 'expired'
  reason?: string | null
  onRetry: () => void
}) {
  const expired = kind === 'expired'
  return (
    <StateCard
      icon={expired ? Hourglass : CircleAlert}
      tone={expired ? 'neutral' : 'error'}
      title={expired ? 'Payment session expired' : "Payment didn't go through"}
      text={
        reason ??
        (expired
          ? 'The payment session timed out before it was completed. Start a new payment to continue.'
          : 'No payment was taken. You can safely try again.')
      }
    >
      <Button type="button" size="lg" onClick={onRetry} className="w-full">
        Try again
      </Button>
    </StateCard>
  )
}

/**
 * Poll-timeout neutral state (W-3-safe): the HitPay checkout may still be
 * settling server-side — retrying would risk a double charge. NO retry CTA.
 */
export function StillConfirmingState() {
  return (
    <StateCard
      icon={Hourglass}
      tone="neutral"
      title="Still confirming your payment"
      text="We're still confirming your payment. Please check back in a few minutes — do NOT pay again while it is confirming."
    />
  )
}

/** Idle entry card for the HitPay flow: what you pay and how. */
export function PayMethodCard({ amount, onStart }: { amount: number; onStart: () => void }) {
  return (
    <section className="flex flex-col gap-5 rounded-3xl bg-card p-5">
      <div className="flex items-start gap-3.5">
        <span aria-hidden="true" className="flex size-11 shrink-0 items-center justify-center rounded-[14px] bg-secondary text-secondary-foreground">
          <ShieldCheck className="size-5" />
        </span>
        <div className="min-w-0">
          <h3 className="font-semibold">DuitNow QR / FPX</h3>
          <p className="mt-0.5 text-sm text-pretty text-muted-foreground">
            Scan with your banking app, or pay by FPX online banking / e-wallet. Secured by HitPay.
          </p>
        </div>
      </div>
      <Button type="button" size="lg" onClick={onStart} className="h-14 w-full text-base">
        Pay RM {amount}
      </Button>
    </section>
  )
}
