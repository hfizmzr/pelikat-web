'use client'

import { useEffect, useState } from 'react'
import QRCode from 'qrcode'
import { QrCode, ShieldCheck } from 'lucide-react'
import { Button } from '@/components/ui/button'

// ── DuitNow QR panel ────────────────────────────────────────────
// Renders the raw DuitNow QR payload IN-APP as a scannable SVG
// (qrcode lib, already a dependency — no new deps added). The QR
// sits on an explicit white tile: QR scanners need light/dark
// contrast, so this tile intentionally does not follow dark mode.
// If QR generation fails or the provider returns no payload, we
// fall back to the hosted checkout URL.

interface DuitNowQrPanelProps {
  /** Raw EMVCo/DuitNow QR payload string from the payment service. */
  payload: string
  amount: number
  eventName: string
  /** Hosted checkout URL used only as a fallback link. */
  fallbackUrl?: string | null
  /** Runner signals "money sent" → move to awaiting confirmation. */
  onPaid: () => void
}

export default function DuitNowQrPanel({ payload, amount, eventName, fallbackUrl, onPaid }: DuitNowQrPanelProps) {
  const [svg, setSvg] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let cancelled = false
    QRCode.toString(payload, { type: 'svg', margin: 1, errorCorrectionLevel: 'M', width: 480 })
      .then((markup) => {
        if (!cancelled) setSvg(markup)
      })
      .catch(() => {
        if (!cancelled) setFailed(true)
      })
    return () => {
      cancelled = true
    }
  }, [payload])

  return (
    <section className="flex flex-col items-center gap-5 rounded-3xl bg-card p-5 text-center">
      <div
        role="img"
        aria-label="DuitNow QR code — scan with your banking app"
        data-testid="duitnow-qr"
        data-qr-payload={payload}
        className="flex size-60 items-center justify-center rounded-2xl bg-white p-3"
      >
        {svg ? (
          <div
            className="size-full [&>svg]:block [&>svg]:size-full"
            dangerouslySetInnerHTML={{ __html: svg }}
          />
        ) : failed ? (
          fallbackUrl ? (
            <Button asChild>
              <a href={fallbackUrl}>Open secure checkout</a>
            </Button>
          ) : (
            <QrCode className="size-10 text-zinc-500" aria-hidden="true" />
          )
        ) : (
          <div className="size-full animate-pulse rounded-lg bg-zinc-200 motion-reduce:animate-none" aria-hidden="true" />
        )}
      </div>

      <div className="max-w-full">
        <p className="text-[32px] leading-none font-bold tracking-tight tabular-nums">RM {amount}</p>
        <p className="mt-2 text-[15px] wrap-break-word text-muted-foreground">{eventName}</p>
      </div>

      <div>
        <h3 className="text-lg leading-snug font-semibold">Scan with your banking app</h3>
        <p className="mt-1 text-[15px] text-pretty text-muted-foreground">
          Open Touch &apos;n Go eWallet, MAE, Boost or any DuitNow-enabled app and scan this code. Payment is
          confirmed here automatically.
        </p>
      </div>

      <Button type="button" size="lg" onClick={onPaid} className="w-full">
        I&apos;ve paid — check status
      </Button>

      <p className="flex items-center gap-1.5 text-[13px] text-muted-foreground">
        <ShieldCheck className="size-4 shrink-0" aria-hidden="true" />
        Payment confirmed automatically via HitPay · DuitNow
      </p>
    </section>
  )
}
