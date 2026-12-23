'use client'

import { CircleCheck, CircleStop, CircleX, Flashlight, FlashlightOff, QrCode, TriangleAlert } from "lucide-react"
import { use, useCallback, useEffect, useRef, useState } from 'react'
import { Html5Qrcode } from 'html5-qrcode'
import { createClient } from '@/lib/supabase/client'
import { toast } from 'sonner'
import { targetOfPreview, type MerchHandover, type RepcPreview, type RepresentativeInput } from '@/lib/repc'
import { MerchHandoverNote } from '@/components/repc/merch-handover-note'
import { ScanConfirmCard } from '@/components/repc/scan-confirm-card'
import { RepresentativeForm } from '@/components/repc/representative-form'
import { ScanFrame, VIEWFINDER_CLASS } from '@/components/repc/scan-frame'
import { MobileHeader } from '@/components/organizer/mobile-parts'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { StatusTag } from '@/components/ui/status-tag'
import {
  confirmSelfCheckIn,
  previewCheckIn,
  representativeCheckIn,
  type RepcCallResult,
  type RepcScanOutcome,
} from '@/components/repc/repc-client'
import { RACE_CONSOLE_STATUSES, malaysiaToday } from '@/lib/event-dates'
import { cn } from '@/lib/utils'

type ScanResult = {
  success: boolean
  alreadyCheckedIn?: boolean
  runner?: {
    name: string
    bib: string
    category?: string
    shirtSize?: string | null
  }
  message: string
  // Orders to hand over now: the check-in already marked them collected.
  merch?: MerchHandover | null
}

type RecentScan = {
  bib: string
  name: string
  time: Date
  success: boolean
  alreadyCheckedIn?: boolean
  // Order numbers handed over at this scan, so the record outlives the card.
  merchOrders?: string[]
}

/** Merch the check-in already marked collected, waiting for staff to confirm
 * they handed it over. Kept apart from the result card, which the next scan
 * replaces. */
type PendingHandover = {
  key: number
  name: string
  bib: string
  merch: MerchHandover
}

function resultFromOutcome(outcome: RepcScanOutcome): ScanResult {
  return {
    success: outcome.success,
    message: outcome.message,
    alreadyCheckedIn: outcome.alreadyCheckedIn,
    runner: outcome.success && outcome.runner
      ? { name: outcome.runner.name, bib: outcome.runner.bib, shirtSize: outcome.runner.shirtSize }
      : undefined,
    merch: outcome.merch ?? null,
  }
}

function resultFromCall(result: RepcCallResult<RepcScanOutcome>): ScanResult {
  return result.kind === 'ok' ? resultFromOutcome(result.value) : { success: false, message: result.message }
}

/** Same pass seen again within this window is ignored (it is still in view). */
const QR_REPEAT_COOLDOWN_MS = 4000

function vibrate(pattern: number | number[]) {
  if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
    navigator.vibrate(pattern)
  }
}

export default function OrganizerMobileScannerPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>
}) {
  // ?event=<id> from the console, home and events list: scan into exactly
  // the race the organizer was looking at.
  const requestedEvent = use(searchParams).event
  const requestedEventId = typeof requestedEvent === 'string' ? requestedEvent : null
  const [scanning, setScanning] = useState(false)
  const [manualInput, setManualInput] = useState('')
  const [scanResult, setScanResult] = useState<ScanResult | null>(null)
  const [recentScans, setRecentScans] = useState<RecentScan[]>([])
  const [torchOn, setTorchOn] = useState(false)
  const [processingBib, setProcessingBib] = useState<string | null>(null)
  // The event is stored with the request it was loaded for. Until the lookup
  // for the *current* ?event= resolves, there is no event to check in to, so
  // a scan can never land in the race the scanner showed a moment ago.
  const [loadedEvent, setLoadedEvent] = useState<{
    request: string | null
    status: 'ok' | 'none' | 'error'
    id: string | null
    name: string
  } | null>(null)
  const currentEvent = loadedEvent && loadedEvent.request === requestedEventId ? loadedEvent : null
  const eventId = currentEvent?.status === 'ok' ? currentEvent.id : null
  const eventName = currentEvent?.name ?? ''
  const eventStatus = currentEvent?.status ?? 'loading'
  const [scanCount, setScanCount] = useState(0)
  const [pendingHandovers, setPendingHandovers] = useState<PendingHandover[]>([])
  // Verify-then-confirm (Track 4): a camera scan only previews the runner;
  // staff confirm self pickup or switch to a representative.
  // The runner belongs to the event they were found in: a bib alone could be
  // someone else's in another race, so the card is only shown (and confirmed)
  // while that event is still the current one.
  const [storedPreview, setPendingPreview] = useState<{
    eventId: string
    preview: RepcPreview
    step: 'confirm' | 'representative'
  } | null>(null)
  const pendingPreview = storedPreview && storedPreview.eventId === eventId ? storedPreview : null
  const [previewBusy, setPreviewBusy] = useState(false)
  const [repError, setRepError] = useState<string | null>(null)
  const previewPendingRef = useRef(false)
  // The event on screen now, for a lookup that finishes after it changed.
  const eventIdRef = useRef(eventId)
  useEffect(() => {
    eventIdRef.current = eventId
  }, [eventId])
  // Keep the camera paused exactly while a runner is on screen or being saved.
  const previewPending = pendingPreview !== null || previewBusy
  useEffect(() => {
    previewPendingRef.current = previewPending
  }, [previewPending])

  const qrRef = useRef<Html5Qrcode | null>(null)
  const busyRef = useRef(false)
  const lastQrRef = useRef<{ text: string; at: number } | null>(null)
  // Read by the camera callback, so a ref (set together with the state).
  const handoverPendingRef = useRef(false)
  // Hand-over keys: a counter, so two check-ins in the same millisecond
  // cannot share a key (confirming one would drop both).
  const handoverKeyRef = useRef(0)
  const scannerContainerId = 'pwa-qr-reader'
  const supabase = createClient()

  // Which race to check runners into: the one the link asked for (if it is
  // this organizer's), else the same "next race" rule as the race console.
  // The old lookup filtered on an 'active' status the schema does not have,
  // so it always fell back to the organizer's furthest-future event.
  useEffect(() => {
    let cancelled = false
    async function loadEvent() {
      const settle = (status: 'ok' | 'none' | 'error', event?: { id: string; name: string } | null) => {
        if (cancelled) return
        setLoadedEvent({ request: requestedEventId, status, id: event?.id ?? null, name: event?.name ?? '' })
      }

      const { data: { user } } = await supabase.auth.getUser()
      const orgId = user?.app_metadata?.organizer_id
      if (!orgId) return settle('none')

      if (requestedEventId) {
        const { data, error } = await supabase
          .from('events')
          .select('id, name')
          .eq('organizer_id', orgId)
          .eq('id', requestedEventId)
          .maybeSingle()
        // A failed lookup must not quietly switch to another race: stop and
        // say so. Only "no such event for this organizer" falls back below.
        if (error) return settle('error')
        if (data) return settle('ok', data)
      }

      const { data, error } = await supabase
        .from('events')
        .select('id, name')
        .eq('organizer_id', orgId)
        .in('status', [...RACE_CONSOLE_STATUSES])
        .gte('event_date', malaysiaToday())
        .order('event_date', { ascending: true })
        .order('id', { ascending: true }) // same tie-breaker as console and home
        .limit(1)
        .maybeSingle()
      if (error) return settle('error')
      settle(data ? 'ok' : 'none', data)
    }
    loadEvent()
    return () => {
      cancelled = true
    }
  }, [supabase, requestedEventId])

  // Shared by typed bibs, confirmed scans and representative check-ins.
  const applyScanResult = useCallback((scanRes: ScanResult, source: 'qr' | 'bib', cleaned: string) => {
    setScanResult(scanRes)

    // Orders this check-in marked collected: hold them on screen until
    // staff confirm the hand-over. The repeat scan of a pass still in view
    // returns no merch (already collected), so it must not wipe them.
    const collected = scanRes.success && scanRes.merch ? scanRes.merch.collected : []
    if (collected.length > 0 && scanRes.merch) {
      handoverPendingRef.current = true
      const merch = scanRes.merch
      const key = ++handoverKeyRef.current
      setPendingHandovers((prev) => [
        {
          key,
          name: scanRes.runner?.name || 'Runner',
          bib: scanRes.runner?.bib || '',
          merch: { collected: merch.collected, notPacked: [] },
        },
        ...prev,
      ])
    }

    if (scanRes.success && !scanRes.alreadyCheckedIn) {
      vibrate([100, 50, 100])
      setScanCount((c) => c + 1)
    } else if (scanRes.alreadyCheckedIn) {
      vibrate([200])
    } else {
      vibrate([500])
    }

    // A QR payload is a long token: show the runner's bib, never the
    // token. A failed scan shows why it failed instead of a name.
    setRecentScans((prev) => [
      {
        bib: scanRes.runner?.bib || (source === 'bib' ? cleaned.toUpperCase() : '—'),
        name: scanRes.runner?.name || scanRes.message,
        time: new Date(),
        success: scanRes.success,
        alreadyCheckedIn: scanRes.alreadyCheckedIn,
        merchOrders: collected.map((o) => o.orderNumber),
      },
      ...prev.slice(0, 9),
    ])
  }, [])

  // Camera scans carry the runner's signed QR payload (never uppercased, it is
  // a token); typed input is a bib number. Both are only looked up here, through
  // /api/repc/preview: the check-in happens once staff confirm who is collecting.
  const processCheckIn = useCallback(
    async (input: string, source: 'qr' | 'bib') => {
      const cleaned = input.trim()
      // A ref, not state: the camera fires for every decoded frame and a
      // state check would read a stale value, letting duplicates through.
      if (!cleaned || busyRef.current) return
      if (!eventId) {
        toast.error(
          eventStatus === 'loading'
            ? 'Still loading the event. Try again in a moment.'
            : eventStatus === 'error'
            ? "Couldn't load the event. Check the connection and reopen the scanner."
            : 'No upcoming event to check in to'
        )
        return
      }

      busyRef.current = true
      setProcessingBib(cleaned)
      setScanResult(null)

      try {
        const preview = await previewCheckIn({ eventId }, source === 'qr' ? { qrPayload: cleaned } : { bibNumber: cleaned })
        if (eventIdRef.current !== eventId) {
          toast.error('The event changed. Find the runner again.')
          return
        }
        if (preview.kind === 'ok') {
          previewPendingRef.current = true
          setRepError(null)
          setPendingPreview({ eventId, preview: preview.value, step: 'confirm' })
          vibrate([60])
        } else {
          applyScanResult({ success: false, message: preview.message }, source, cleaned)
        }
      } catch {
        setScanResult({ success: false, message: 'Network error. Please try again.' })
        vibrate([500])
      } finally {
        busyRef.current = false
        setProcessingBib(null)
      }
    },
    [eventId, eventStatus, applyScanResult]
  )


  const closePreview = useCallback(() => {
    previewPendingRef.current = false
    setPendingPreview(null)
    setRepError(null)
  }, [])

  // A half-filled representative form (with its photos) is never replaced by
  // a new search; a runner still waiting for confirmation is.
  const canFindByBib =
    manualInput.trim() !== '' && !processingBib && !previewBusy && pendingPreview?.step !== 'representative'
  const findByBib = () => {
    if (!canFindByBib) return
    closePreview() // a failed search must not leave the previous runner up
    void processCheckIn(manualInput, 'bib')
    setManualInput('')
  }

  const confirmPreview = useCallback(async (preview: RepcPreview) => {
    if (!eventId) return
    setPreviewBusy(true)
    const scanRes = resultFromCall(await confirmSelfCheckIn({ eventId }, targetOfPreview(preview)))
    setPreviewBusy(false)
    closePreview()
    applyScanResult(scanRes, 'bib', preview.bibNumber)
  }, [eventId, applyScanResult, closePreview])

  const submitRepresentative = useCallback(
    async (preview: RepcPreview, input: RepresentativeInput, photos: { face: Blob; ic: Blob }) => {
      if (!eventId) return
      setPreviewBusy(true)
      setRepError(null)
      const result = await representativeCheckIn({ eventId }, targetOfPreview(preview), input, photos)
      setPreviewBusy(false)
      if (result.kind !== 'ok' || !result.value.success) {
        // Keep the form (and the photos) so staff can fix and resend.
        setRepError(result.kind === 'ok' ? result.value.message : result.message)
        return
      }
      closePreview()
      applyScanResult(
        resultFromOutcome({ ...result.value, message: `Checked in · collected by ${input.name.trim()}` }),
        'bib',
        preview.bibNumber
      )
    },
    [eventId, applyScanResult, closePreview]
  )

  // The camera callback is registered once, when the camera starts: route it
  // through a ref so it always uses the latest handler (and the event that
  // finished loading after Start was tapped).
  const processRef = useRef(processCheckIn)
  useEffect(() => {
    processRef.current = processCheckIn
  }, [processCheckIn])

  // A pass held up to the camera decodes on every frame: handle it once, then
  // ignore the same QR for a few seconds so it is not checked in repeatedly.
  const onQrDecoded = useCallback(async (decodedText: string) => {
    const last = lastQrRef.current
    // Camera paused while a merch hand-over awaits confirmation; typed bibs
    // (deliberate) still go through.
    if (busyRef.current || handoverPendingRef.current || previewPendingRef.current) return
    if (last && last.text === decodedText && Date.now() - last.at < QR_REPEAT_COOLDOWN_MS) return
    lastQrRef.current = { text: decodedText, at: Date.now() }
    await processRef.current(decodedText, 'qr')
    lastQrRef.current = { text: decodedText, at: Date.now() }
  }, [])

  // Filter the latest queued state, not this render's snapshot: a check-in
  // that queued another hand-over before this render committed must survive,
  // and must keep the camera paused.
  const confirmHandover = (key: number) => {
    setPendingHandovers((prev) => {
      const next = prev.filter((h) => h.key !== key)
      handoverPendingRef.current = next.length > 0
      return next
    })
  }
  const handoverPending = pendingHandovers.length > 0

  const startScanning = useCallback(async () => {
    if (scanning) return
    setScanning(true)
    setScanResult(null)

    try {
      qrRef.current = new Html5Qrcode(scannerContainerId)
      await qrRef.current.start(
        { facingMode: 'environment' },
        // Runner passes are square QR codes: a square scan box sized to the
        // viewfinder. The old 220x120 strip (a 1D-barcode shape) cut the QR
        // off top and bottom, so it only decoded with the pass held far away.
        {
          fps: 15,
          qrbox: (w: number, h: number) => {
            const size = Math.max(120, Math.floor(Math.min(w, h) * 0.75))
            return { width: size, height: size }
          },
        },
        (decodedText) => {
          void onQrDecoded(decodedText)
        },
        () => {}
      )
    } catch {
      setScanning(false)
      toast.error('Camera access denied. Please allow camera permissions.')
    }
  }, [scanning, onQrDecoded])

  const stopScanning = useCallback(async () => {
    if (qrRef.current && scanning) {
      try {
        await qrRef.current.stop()
        qrRef.current.clear()
      } catch {}
    }
    setScanning(false)
    setTorchOn(false)
  }, [scanning])

  const toggleTorch = useCallback(async () => {
    if (!qrRef.current || !scanning) return
    try {
      const newState = !torchOn
      // @ts-expect-error - torch API is not in types
      await qrRef.current.applyVideoConstraints({ advanced: [{ torch: newState }] })
      setTorchOn(newState)
    } catch {}
  }, [scanning, torchOn])

  useEffect(() => {
    return () => {
      if (qrRef.current) {
        qrRef.current.stop().catch(() => {})
      }
    }
  }, [])

  const resultLook = !scanResult
    ? null
    : scanResult.alreadyCheckedIn
    ? { icon: TriangleAlert, title: 'Already checked in', className: 'bg-attention text-attention-foreground' }
    : scanResult.success
    ? { icon: CircleCheck, title: 'Checked in', className: 'bg-secondary text-secondary-foreground' }
    : { icon: CircleX, title: 'Not checked in', className: 'bg-destructive/10 text-destructive' }

  return (
    <div className="flex w-full flex-col">
      <MobileHeader
        title="Scanner"
        description={
          eventStatus === 'loading'
            ? 'Loading event…'
            : eventStatus === 'error'
            ? "Couldn't load the event"
            : eventName || 'No upcoming event'
        }
        action={
          <>
            {scanning && (
              <Button
                variant={torchOn ? 'secondary' : 'ghost'}
                size="icon"
                aria-label="Torch"
                aria-pressed={torchOn}
                onClick={toggleTorch}
              >
                {torchOn ? <Flashlight className="size-5" /> : <FlashlightOff className="size-5" />}
              </Button>
            )}
            <StatusTag tone="success" className="h-8 rounded-full px-3 text-sm tabular-nums">
              {scanCount}
              <span className="sr-only"> checked in</span>
            </StatusTag>
          </>
        }
      />

      <div className="flex flex-col gap-4 px-4 pt-2 pb-8">
        <div className={cn('relative w-full', VIEWFINDER_CLASS)}>
          <div
            id={scannerContainerId}
            className="w-full"
            style={{ minHeight: scanning ? 220 : 0 }}
          />

          {!scanning && (
            <div className="flex flex-col items-center justify-center gap-4 px-6 py-7">
              <ScanFrame />
              <p className="text-center text-sm">
                Start the camera to scan a runner&apos;s QR pass
              </p>
            </div>
          )}

          {/* The scanner draws its own frame over the picture; this only says what it is doing. */}
          {scanning && (
            <div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center">
              <p role="status" className="flex items-center gap-2 rounded-full bg-[#0f2624]/85 px-3.5 py-1.5 text-[13px] font-medium">
                <span aria-hidden="true" className={cn('size-2 rounded-full', previewPending || handoverPending ? 'bg-[#ffb95c]' : 'bg-[#5adacf]')} />
                {pendingPreview ? 'Paused: confirm the runner below' : handoverPending ? 'Paused: confirm merch below' : 'Scanning'}
              </p>
            </div>
          )}
        </div>

        <Button
          size="lg"
          variant={scanning ? 'destructive' : 'default'}
          onClick={scanning ? stopScanning : startScanning}
          className="min-h-14 w-full text-base"
        >
          {scanning ? <CircleStop className="size-5" /> : <QrCode className="size-5" />}
          {scanning ? 'Stop scanner' : 'Start camera scanner'}
        </Button>

        <div className="flex gap-2">
          <Input
            className="h-12 flex-1 bg-card"
            placeholder="Bib number"
            aria-label="Bib number"
            autoComplete="off"
            enterKeyHint="search"
            value={manualInput}
            onChange={(e) => setManualInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') findByBib()
            }}
          />
          <Button size="lg" variant="secondary" onClick={findByBib} disabled={!canFindByBib}>
            {processingBib ? '...' : 'Find'}
          </Button>
        </div>

        {/* Runner found by QR or bib, waiting for staff to confirm who collects (camera paused) */}
        {pendingPreview?.step === 'confirm' && (
          <ScanConfirmCard
            preview={pendingPreview.preview}
            busy={previewBusy}
            onConfirm={() => confirmPreview(pendingPreview.preview)}
            onRepresentative={() => {
              setRepError(null)
              setPendingPreview({ ...pendingPreview, step: 'representative' })
            }}
            onCancel={closePreview}
          />
        )}
        {pendingPreview?.step === 'representative' && (
          <RepresentativeForm
            preview={pendingPreview.preview}
            busy={previewBusy}
            error={repError}
            onSubmit={(input, photos) => submitRepresentative(pendingPreview.preview, input, photos)}
            onCancel={() => setPendingPreview({ ...pendingPreview, step: 'confirm' })}
          />
        )}

        {/* Merch hand-overs waiting for confirmation (camera paused) */}
        {pendingHandovers.map((h) => (
          <section
            key={h.key}
            aria-label={`Merch to hand over to ${h.name}`}
            className="rounded-3xl bg-attention p-5 text-attention-foreground"
          >
            <h2 className="text-lg leading-snug font-semibold">
              Hand over merch to {h.name}
              {h.bib && <span className="ml-2 inline-block font-medium whitespace-nowrap tabular-nums">{h.bib}</span>}
            </h2>
            <MerchHandoverNote
              merch={h.merch}
              className="mt-2 flex items-start gap-2 text-[15px]"
            />
            <Button size="lg" onClick={() => confirmHandover(h.key)} className="mt-4 min-h-14 w-full text-base">
              Merch handed over
            </Button>
            <p className="mt-2.5 text-center text-[13px]">
              The camera is paused until you confirm. Typed bib numbers still work.
            </p>
          </section>
        ))}

        {/* Result card */}
        {scanResult && resultLook && (
          <div role="status" className={cn('rounded-3xl p-5', resultLook.className)}>
            <div className="flex items-start gap-3">
              <resultLook.icon aria-hidden="true" className="mt-0.5 size-6 shrink-0" />
              <div className="min-w-0 flex-1">
                <p className="text-lg leading-snug font-semibold">{resultLook.title}</p>
                <p className="mt-0.5 text-[15px] wrap-break-word">{scanResult.message}</p>
              </div>
            </div>

            {scanResult.runner && (
              <div className="mt-4 rounded-2xl bg-card p-4 text-card-foreground">
                <p className="text-[28px] leading-none font-bold tracking-tight tabular-nums">{scanResult.runner.bib}</p>
                <p className="mt-2 text-base font-semibold wrap-break-word">{scanResult.runner.name}</p>
                {scanResult.runner.shirtSize && (
                  <p className="text-sm text-muted-foreground">Size: {scanResult.runner.shirtSize}</p>
                )}
              </div>
            )}

            {/* Paid orders not packed yet (nothing to hand over now). Orders
                this check-in collected are held in the panel above. */}
            {scanResult.merch && scanResult.merch.notPacked.length > 0 && (
              <MerchHandoverNote
                merch={{ collected: [], notPacked: scanResult.merch.notPacked }}
                className="mt-3 flex items-start gap-2 rounded-2xl bg-card p-4 text-[15px] text-card-foreground"
              />
            )}
          </div>
        )}

        {/* Recent scans */}
        {recentScans.length > 0 && (
          <section aria-labelledby="recent-scans" className="rounded-3xl bg-card px-5 pt-5 pb-2">
            <div className="flex items-baseline justify-between gap-3">
              <h2 id="recent-scans" className="text-lg leading-snug font-semibold">Recent scans</h2>
              <span className="text-[13px] text-muted-foreground">{recentScans.length} scanned</span>
            </div>
            <ul className="mt-1 divide-y divide-border">
              {recentScans.map((scan, i) => {
                const Icon = scan.alreadyCheckedIn ? TriangleAlert : scan.success ? CircleCheck : CircleX
                return (
                  <li key={i} className="flex items-center gap-3 py-3">
                    <Icon
                      aria-label={scan.alreadyCheckedIn ? 'Already checked in' : scan.success ? 'Checked in' : 'Not checked in'}
                      role="img"
                      className={cn(
                        'size-5 shrink-0',
                        scan.alreadyCheckedIn ? 'text-warning' : scan.success ? 'text-success' : 'text-destructive',
                      )}
                    />
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium">{scan.name}</p>
                      <p className="text-[13px] tabular-nums text-muted-foreground">{scan.bib}</p>
                      {scan.merchOrders && scan.merchOrders.length > 0 && (
                        <p className="truncate text-[13px] text-muted-foreground">Merch: {scan.merchOrders.join(', ')}</p>
                      )}
                    </div>
                    <span className="shrink-0 text-[13px] tabular-nums text-muted-foreground">
                      {scan.time.toLocaleTimeString('en-MY', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                    </span>
                  </li>
                )
              })}
            </ul>
          </section>
        )}
      </div>
    </div>
  )
}
