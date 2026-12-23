'use client'

import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { Html5Qrcode } from 'html5-qrcode'
import { CircleCheck, CircleX, QrCode, TriangleAlert, UserRoundCheck, Users } from 'lucide-react'
import { SegmentedControl } from '@/components/app/segmented-control'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { StatusTag } from '@/components/ui/status-tag'
import { cn } from '@/lib/utils'
import { targetOfPreview, type RepcLinkStatus, type RepcPreview, type RepcTarget } from '@/lib/repc'
import { MerchHandoverNote } from '@/components/repc/merch-handover-note'
import { ScanConfirmCard } from '@/components/repc/scan-confirm-card'
import { RepresentativeForm } from '@/components/repc/representative-form'
import {
  confirmSelfCheckIn,
  consentProxyCheckIn,
  previewCheckIn,
  representativeCheckIn,
  type RepcCallResult,
  type RepcClientContext,
  type RepcScanOutcome,
} from '@/components/repc/repc-client'

type RecentCheckIn = {
  name: string
  bib: string
  shirtSize?: string | null
  time: Date
  alreadyCheckedIn?: boolean
  via?: string
}

/** What the page is waiting for, so only that control says so. */
type BusyAction = 'lookup' | 'confirm' | 'proxy' | null
type ScannerMode = 'checkin' | 'collector' | null
/** Who is standing at the counter. */
type Collector = 'runner' | 'other'
/** A failed BIB search or consent code shows its reason right at that control, not up at the top. */
type ShownResult = RepcScanOutcome & { at?: 'bib' | 'consent' }
type Step = { kind: 'idle' } | { kind: 'confirm'; preview: RepcPreview } | { kind: 'representative'; preview: RepcPreview }

function vibrate(pattern: number | number[]) {
  if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
    navigator.vibrate(pattern)
  }
}

const COLLECTORS = [
  { value: 'runner', label: 'Runner is here', icon: UserRoundCheck },
  { value: 'other', label: 'Someone else is collecting', icon: Users },
] as const

/** Never wider than the camera picture: html5-qrcode refuses to start if it is. */
const qrbox = (width: number, height: number) => {
  const size = Math.min(250, width, height)
  return { width: size, height: size }
}

type Props = {
  context: RepcClientContext
  /** Organizer only: find a runner by BIB without a QR. Scanner links never get this. */
  bibSearch?: boolean
  /** A kit was just collected (not a repeat): refresh stock shown on the page. */
  onCheckedIn?: () => void
  /** Scanner links: the link stopped working (revoked, expired …). */
  onLinkLost?: (status: Exclude<RepcLinkStatus, 'valid'>, message: string) => void
  recentLimit?: number
  /** Cards shown beside the scanner, above the recent check-ins. */
  children?: React.ReactNode
}

export function RepcScanner({ context, bibSearch = false, onCheckedIn, onLinkLost, recentLimit = 5, children }: Props) {
  const [collector, setCollector] = useState<Collector>('runner')
  const [scannerMode, setScannerMode] = useState<ScannerMode>(null)
  const [step, setStep] = useState<Step>({ kind: 'idle' })
  const [busyAction, setBusyAction] = useState<BusyAction>(null)
  const busy = busyAction !== null
  const [scanResult, setScanResult] = useState<ShownResult | null>(null)
  const [repError, setRepError] = useState<string | null>(null)
  const [cameraError, setCameraError] = useState<string | null>(null)
  const [recent, setRecent] = useState<RecentCheckIn[]>([])
  const [searchQuery, setSearchQuery] = useState('')
  const [proxyBib, setProxyBib] = useState('')
  const [proxyCode, setProxyCode] = useState('')
  const [collectorQrPayload, setCollectorQrPayload] = useState('')
  const absentBibId = useId()
  const consentCodeId = useId()
  const scannerRef = useRef<Html5Qrcode | null>(null)
  const scanBusyRef = useRef(false)
  const actionBusyRef = useRef(false)
  const scanning = scannerMode !== null

  // Unwrap a call: link problems go to the page, errors become a failed result.
  const settle = useCallback(
    <T,>(result: RepcCallResult<T>, at?: ShownResult['at']): T | null => {
      if (result.kind === 'ok') return result.value
      if (result.kind === 'link') onLinkLost?.(result.status, result.message)
      setScanResult({ success: false, message: result.message, alreadyCheckedIn: false, merch: null, at })
      vibrate([80, 80, 80])
      return null
    },
    [onLinkLost]
  )

  const record = useCallback(
    (outcome: ShownResult, via?: string) => {
      setScanResult(outcome)
      vibrate(outcome.success ? (outcome.alreadyCheckedIn ? [80, 60, 80] : 120) : [80, 80, 80])
      if (outcome.success && outcome.runner) {
        const runner = outcome.runner
        setRecent((prev) => [
          { name: runner.name, bib: runner.bib, shirtSize: runner.shirtSize, time: new Date(), alreadyCheckedIn: outcome.alreadyCheckedIn, via },
          ...prev.slice(0, recentLimit - 1),
        ])
      }
      if (outcome.success && !outcome.alreadyCheckedIn) onCheckedIn?.()
    },
    [onCheckedIn, recentLimit]
  )

  // Look the runner up and show who they are. Nothing is checked in until
  // staff confirm, for a scanned QR and a typed BIB alike.
  const lookUp = useCallback(
    async (target: RepcTarget): Promise<boolean> => {
      actionBusyRef.current = true
      setBusyAction('lookup')
      try {
        const preview = settle(await previewCheckIn(context, target), 'bibNumber' in target ? 'bib' : undefined)
        if (!preview) return false
        // Stop the camera while staff decide; the next runner restarts it.
        setScannerMode(null)
        setStep({ kind: 'confirm', preview })
        vibrate(60)
        return true
      } finally {
        setBusyAction(null)
        actionBusyRef.current = false
      }
    },
    [context, settle]
  )

  const handleScan = useCallback(
    async (qrPayload: string) => {
      if (scanBusyRef.current || actionBusyRef.current) return
      scanBusyRef.current = true
      setScanResult(null)

      if (scannerMode === 'collector') {
        setCollectorQrPayload(qrPayload)
        setScanResult({
          success: true,
          message: 'Collector QR captured. Enter the absent runner BIB and consent code to complete proxy collection.',
          alreadyCheckedIn: false,
          merch: null,
        })
        vibrate(80)
        setScannerMode(null)
        window.setTimeout(() => {
          scanBusyRef.current = false
        }, 700)
        return
      }

      try {
        await lookUp({ qrPayload })
      } finally {
        window.setTimeout(() => {
          scanBusyRef.current = false
        }, 700)
      }
    },
    [lookUp, scannerMode]
  )

  useEffect(() => {
    let cancelled = false
    if (scannerMode && !scannerRef.current) {
      const scanner = new Html5Qrcode('repc-qr-reader')
      scannerRef.current = scanner
      scanner
        .start(
          { facingMode: 'environment' },
          { fps: 10, qrbox },
          async (decodedText) => {
            if (!cancelled) await handleScan(decodedText)
          },
          () => {}
        )
        .then(() => {
          if (cancelled) {
            Promise.resolve().then(() => scanner.stop()).then(() => scanner.clear()).catch(() => {})
          }
        })
        .catch(() => {
          if (!cancelled) setCameraError('Could not start camera. Check camera permissions for this site.')
        })
    }
    return () => {
      cancelled = true
      const scanner = scannerRef.current
      scannerRef.current = null
      if (scanner) Promise.resolve().then(() => scanner.stop()).then(() => scanner.clear()).catch(() => {})
    }
  }, [handleScan, scannerMode])

  const toggleScanning = (mode: Exclude<ScannerMode, null>) => {
    setCameraError(null)
    if (scannerMode === mode) {
      setScannerMode(null)
      return
    }
    setStep({ kind: 'idle' })
    setScanResult(null)
    setScannerMode(mode)
  }

  // The collector's QR, BIB and code belong to one person: never keep them for
  // the next one, or the kit is logged under the wrong name.
  const switchCollector = (next: Collector) => {
    setCollector(next)
    setProxyBib('')
    setProxyCode('')
    setCollectorQrPayload('')
  }

  const chooseCollector = (next: Collector) => {
    setScannerMode(null)
    setCameraError(null)
    setScanResult(null)
    switchCollector(next)
  }

  const confirm = async (preview: RepcPreview) => {
    if (actionBusyRef.current) return
    actionBusyRef.current = true
    setBusyAction('confirm')
    setScanResult(null)
    try {
      const outcome = settle(await confirmSelfCheckIn(context, targetOfPreview(preview)))
      if (outcome) {
        record(outcome, preview.qrPayload ? 'Self' : 'BIB search')
        setStep({ kind: 'idle' })
      }
    } finally {
      setBusyAction(null)
      actionBusyRef.current = false
    }
  }

  const submitRepresentative = async (
    preview: RepcPreview,
    input: Parameters<typeof representativeCheckIn>[2],
    photos: { face: Blob; ic: Blob }
  ) => {
    if (actionBusyRef.current) return
    actionBusyRef.current = true
    setBusyAction('confirm')
    setRepError(null)
    try {
      const result = await representativeCheckIn(context, targetOfPreview(preview), input, photos)
      if (result.kind === 'link') {
        onLinkLost?.(result.status, result.message)
        return
      }
      if (result.kind === 'error') {
        setRepError(result.message)
        return
      }
      if (!result.value.success) {
        setRepError(result.value.message)
        return
      }
      record(
        { ...result.value, message: `Checked in · collected by ${result.value.representativeName ?? input.name.trim()}` },
        'Representative'
      )
      setStep({ kind: 'idle' })
    } finally {
      setBusyAction(null)
      actionBusyRef.current = false
    }
  }

  const handleBibSearch = async () => {
    const bibNumber = searchQuery.trim()
    // Leave a half-filled representative form (and its photos) alone.
    if (actionBusyRef.current || !bibNumber || step.kind === 'representative') return
    // Clear the previous runner first: a failed search must not leave them up.
    setStep({ kind: 'idle' })
    setScanResult(null)
    if (await lookUp({ bibNumber })) setSearchQuery('')
  }

  const handleProxyCheckIn = async () => {
    // Leave a half-filled representative form (and its photos) alone.
    if (actionBusyRef.current || !proxyBib || !proxyCode || !collectorQrPayload || step.kind === 'representative') return
    actionBusyRef.current = true
    setBusyAction('proxy')
    // Close another runner's card: it would hide this result and its merch note.
    setStep({ kind: 'idle' })
    setScanResult(null)
    try {
      const outcome = settle(
        await consentProxyCheckIn(context, { absentBib: proxyBib, consentCode: proxyCode, collectorQrPayload }),
        'consent'
      )
      if (!outcome) return
      record(
        outcome.success && outcome.collectorName
          ? { ...outcome, message: `${outcome.message} · collected by ${outcome.collectorName}` }
          : { ...outcome, at: outcome.success ? undefined : 'consent' },
        'Consent code'
      )
      // Ready for the next person in the queue.
      if (outcome.success) switchCollector('runner')
    } finally {
      setBusyAction(null)
      actionBusyRef.current = false
    }
  }

  const canProxy = !busy && !!proxyBib && !!proxyCode && !!collectorQrPayload && step.kind !== 'representative'

  return (
    <div className="@container">
      <div className="grid gap-5 @3xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] @3xl:items-start">
        <Card role="region" aria-label="Check in a runner" className="gap-4 p-4">
          <h2 className="sr-only">Check in a runner</h2>

          {/* Only between runners: with one on screen, their card asks who is collecting. */}
          {step.kind === 'idle' && (
            <SegmentedControl
              label="Who is collecting"
              options={COLLECTORS}
              value={collector}
              onChange={chooseCollector}
              disabled={busy}
              className="flex-wrap rounded-3xl *:min-h-12 *:grow *:basis-52 *:text-[15px]"
            />
          )}

          {/* A confirm that failed (network) keeps the runner up, with the reason here */}
          {scanResult && !scanResult.at && (step.kind === 'idle' || (step.kind === 'confirm' && !scanResult.success)) && (
            <ScanResultPanel result={scanResult} />
          )}

          {step.kind === 'confirm' && (
            <ScanConfirmCard
              preview={step.preview}
              busy={busy}
              onConfirm={() => confirm(step.preview)}
              onRepresentative={() => {
                setRepError(null)
                setStep({ kind: 'representative', preview: step.preview })
              }}
              onCancel={() => setStep({ kind: 'idle' })}
            />
          )}

          {step.kind === 'representative' && (
            <RepresentativeForm
              preview={step.preview}
              busy={busy}
              error={repError}
              onSubmit={(input, photos) => submitRepresentative(step.preview, input, photos)}
              onCancel={() => setStep({ kind: 'confirm', preview: step.preview })}
            />
          )}

          {step.kind === 'idle' && (
            <Viewfinder scanning={scanning}>
              {collector === 'runner' ? (
                <Button
                  size="lg"
                  onClick={() => toggleScanning('checkin')}
                  variant={scannerMode === 'checkin' ? 'destructive' : 'default'}
                  disabled={busy}
                  className="min-h-14 w-full text-base"
                >
                  {scannerMode === 'checkin' ? 'Stop runner scanner' : 'Scan runner QR'}
                </Button>
              ) : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                    <p className="text-[15px]">
                      {collectorQrPayload
                        ? "The collector's QR is captured."
                        : "First, scan the collector's own Digital BIB QR."}
                    </p>
                    <StatusTag tone={collectorQrPayload ? 'success' : 'warning'}>
                      {collectorQrPayload ? 'Captured' : 'Required'}
                    </StatusTag>
                  </div>
                  <Button
                    size="lg"
                    onClick={() => toggleScanning('collector')}
                    variant={scannerMode === 'collector' ? 'destructive' : collectorQrPayload ? 'secondary' : 'default'}
                    disabled={busy}
                    className="min-h-14 w-full text-base"
                  >
                    {scannerMode === 'collector' ? 'Stop collector scanner' : 'Scan collector QR'}
                  </Button>
                </>
              )}
            </Viewfinder>
          )}

          {cameraError && (
            <p role="alert" className="flex items-center gap-2 rounded-2xl bg-destructive/10 p-3 text-[15px] text-destructive">
              <CircleX className="size-5 shrink-0" aria-hidden="true" />
              {cameraError}
            </p>
          )}

          {busyAction === 'lookup' && <p className="px-1 text-[15px] text-muted-foreground">Checking…</p>}

          {scanResult?.at === 'bib' && step.kind === 'idle' && <ScanResultPanel result={scanResult} />}
          {collector === 'runner' && bibSearch && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-border px-1 pt-4">
              <p className="font-medium">No QR code?</p>
              <div className="flex grow basis-56 gap-2">
                <Input
                  placeholder="Enter BIB number"
                  aria-label="BIB number"
                  value={searchQuery}
                  autoComplete="off"
                  autoCapitalize="characters"
                  enterKeyHint="search"
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && handleBibSearch()}
                  className="h-12"
                />
                <Button
                  size="lg"
                  variant="secondary"
                  onClick={handleBibSearch}
                  disabled={busy || !searchQuery.trim() || step.kind === 'representative'}
                  aria-label="Find runner by BIB"
                >
                  Find
                </Button>
              </div>
            </div>
          )}

          {collector === 'other' && step.kind === 'idle' && (
            <div className="flex flex-col gap-4 px-1 pb-1">
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor={absentBibId}>Absent runner&apos;s BIB</Label>
                  <Input
                    id={absentBibId}
                    value={proxyBib}
                    autoComplete="off"
                    autoCapitalize="characters"
                    onChange={(e) => setProxyBib(e.target.value)}
                    className="h-12"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor={consentCodeId}>Consent code</Label>
                  <Input
                    id={consentCodeId}
                    value={proxyCode}
                    maxLength={6}
                    autoComplete="off"
                    autoCapitalize="characters"
                    placeholder="6 characters"
                    onChange={(e) => setProxyCode(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && handleProxyCheckIn()}
                    className="h-12"
                  />
                </div>
              </div>
              {scanResult?.at === 'consent' && <ScanResultPanel result={scanResult} />}
              <Button size="lg" className="min-h-14 w-full text-base" onClick={handleProxyCheckIn} disabled={!canProxy}>
                {busyAction === 'proxy' ? 'Checking in…' : 'Check in with consent code'}
              </Button>
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
                <p className="grow basis-64 text-[14px] text-muted-foreground">
                  <span className="block text-[15px] font-medium text-foreground">No consent code?</span>
                  Scan the QR the runner sent them, then choose &quot;Someone else is collecting&quot;. You will take a photo
                  of the collector and their IC.
                </p>
                <Button
                  variant="outline"
                  disabled={busy}
                  onClick={() => {
                    switchCollector('runner')
                    toggleScanning('checkin')
                  }}
                >
                  <QrCode />
                  Scan the runner&apos;s QR
                </Button>
              </div>
            </div>
          )}
        </Card>

        <div className="flex min-w-0 flex-col gap-5">
          {children}
          <Card role="region" aria-label="Recent check-ins" className="gap-2 px-6 pb-4">
            <div>
              <h2 className="text-lg font-semibold">Recent check-ins</h2>
              <p className="text-[13px] text-muted-foreground">Your latest check-ins on this device</p>
            </div>
            {recent.length > 0 ? (
              <ul className="divide-y divide-border">
                {recent.map((checkin) => (
                  <li key={`${checkin.bib}-${checkin.time.getTime()}`} className="flex min-h-14 items-center gap-3 py-2">
                    <div className="min-w-0 flex-1">
                      <p className="font-medium">{checkin.name}</p>
                      <p className="text-[13px] text-muted-foreground">
                        {[checkin.bib, checkin.shirtSize && `Shirt ${checkin.shirtSize}`, checkin.via].filter(Boolean).join(' · ')}
                      </p>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1">
                      <StatusTag tone={checkin.alreadyCheckedIn ? 'warning' : 'success'}>
                        {checkin.alreadyCheckedIn ? 'Already in' : 'Checked in'}
                      </StatusTag>
                      <span className="text-[13px] text-muted-foreground tabular-nums">
                        {checkin.time.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="py-3 text-muted-foreground">No check-ins yet</p>
            )}
          </Card>
        </div>
      </div>
    </div>
  )
}

/** The camera picture, or a dark stand-in with the same corners while it is off. */
function Viewfinder({ scanning, children }: { scanning: boolean; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-3">
      <div className="flex min-h-60 items-center justify-center overflow-hidden rounded-3xl bg-[#0f2624] text-[#e6f5f2]">
        {scanning ? (
          <div id="repc-qr-reader" className="w-full" />
        ) : (
          <div aria-hidden="true" className="relative flex size-44 items-center justify-center">
            <svg viewBox="0 0 196 196" fill="none" stroke="#5adacf" strokeWidth="6" strokeLinecap="round" className="absolute inset-0 size-full">
              <path d="M4 52V28A24 24 0 0 1 28 4H52M144 4H168A24 24 0 0 1 192 28V52M192 144V168A24 24 0 0 1 168 192H144M52 192H28A24 24 0 0 1 4 168V144" />
            </svg>
            <QrCode className="size-14" strokeWidth={1.5} />
          </div>
        )}
      </div>
      {children}
    </div>
  )
}

function ScanResultPanel({ result }: { result: RepcScanOutcome }) {
  const { runner } = result
  // Staff may have scrolled down to the control they used, or have the keyboard open.
  const panelRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    panelRef.current?.scrollIntoView?.({ block: 'nearest' })
  }, [result])
  const Icon = !result.success ? CircleX : result.alreadyCheckedIn ? TriangleAlert : CircleCheck
  return (
    <div
      ref={panelRef}
      role="status"
      className={cn(
        'scroll-mt-20 scroll-mb-4 flex items-start gap-4 rounded-3xl p-5',
        !result.success
          ? 'bg-destructive/10 text-destructive'
          : result.alreadyCheckedIn
            ? 'bg-attention text-attention-foreground'
            : 'bg-secondary text-secondary-foreground',
      )}
    >
      <Icon className="size-9 shrink-0" strokeWidth={1.75} aria-hidden="true" />
      <div className="min-w-0 flex-1 space-y-1">
        {runner && (
          <p className="text-xl leading-snug font-semibold">
            {runner.name} <span className="font-medium tabular-nums">{runner.bib}</span>
          </p>
        )}
        <p className={runner ? 'text-[15px]' : 'font-medium'}>{result.message}</p>
        {runner?.shirtSize && (
          <p className="text-[17px] font-semibold">
            Shirt {runner.shirtSize}
            {typeof runner.remainingQty === 'number' && (
              <span className="text-[15px] font-normal"> · {runner.remainingQty} left</span>
            )}
          </p>
        )}
        {result.merch && <MerchHandoverNote merch={result.merch} />}
      </div>
    </div>
  )
}
