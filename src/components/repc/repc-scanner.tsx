'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { Html5Qrcode } from 'html5-qrcode'
import { CheckCircle, QrCode, Search, Users, XCircle } from 'lucide-react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import type { RepcCheckInResult, RepcLinkStatus, RepcPreview } from '@/lib/repc'
import { MerchHandoverNote } from '@/components/repc/merch-handover-note'
import { ScanConfirmCard } from '@/components/repc/scan-confirm-card'
import { RepresentativeForm } from '@/components/repc/representative-form'
import {
  confirmSelfCheckIn,
  consentProxyCheckIn,
  previewScan,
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

type ScannerMode = 'checkin' | 'collector' | null
type Step = { kind: 'idle' } | { kind: 'confirm'; preview: RepcPreview } | { kind: 'representative'; preview: RepcPreview }

function vibrate(pattern: number | number[]) {
  if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
    navigator.vibrate(pattern)
  }
}

function outcomeFromRpc(result: RepcCheckInResult): RepcScanOutcome {
  return {
    success: result.success,
    message: result.message,
    alreadyCheckedIn: result.alreadyCheckedIn,
    runner: result.bibNumber
      ? { name: result.runnerName || 'Unknown', bib: result.bibNumber, shirtSize: result.shirtSize, remainingQty: result.remainingQty }
      : undefined,
    merch: result.merch ?? null,
  }
}

type Props = {
  context: RepcClientContext
  /** Organizer only: BIB search without a QR. Scanner links never get this. */
  manualSearch?: (bib: string) => Promise<RepcCheckInResult>
  /** Scanner links: the link stopped working (revoked, expired …). */
  onLinkLost?: (status: Exclude<RepcLinkStatus, 'valid'>, message: string) => void
  recentLimit?: number
}

export function RepcScanner({ context, manualSearch, onLinkLost, recentLimit = 5 }: Props) {
  const [scannerMode, setScannerMode] = useState<ScannerMode>(null)
  const [step, setStep] = useState<Step>({ kind: 'idle' })
  const [busy, setBusy] = useState(false)
  const [scanResult, setScanResult] = useState<RepcScanOutcome | null>(null)
  const [repError, setRepError] = useState<string | null>(null)
  const [cameraError, setCameraError] = useState<string | null>(null)
  const [recent, setRecent] = useState<RecentCheckIn[]>([])
  const [searchQuery, setSearchQuery] = useState('')
  const [proxyBib, setProxyBib] = useState('')
  const [proxyCode, setProxyCode] = useState('')
  const [collectorQrPayload, setCollectorQrPayload] = useState('')
  const scannerRef = useRef<Html5Qrcode | null>(null)
  const scanBusyRef = useRef(false)
  const actionBusyRef = useRef(false)
  const scanning = scannerMode !== null

  // Unwrap a call: link problems go to the page, errors become a failed result.
  const settle = useCallback(
    <T,>(result: RepcCallResult<T>): T | null => {
      if (result.kind === 'ok') return result.value
      if (result.kind === 'link') onLinkLost?.(result.status, result.message)
      setScanResult({ success: false, message: result.message, alreadyCheckedIn: false, merch: null })
      vibrate([80, 80, 80])
      return null
    },
    [onLinkLost]
  )

  const record = useCallback(
    (outcome: RepcScanOutcome, via?: string) => {
      setScanResult(outcome)
      vibrate(outcome.success ? (outcome.alreadyCheckedIn ? [80, 60, 80] : 120) : [80, 80, 80])
      if (outcome.success && outcome.runner) {
        const runner = outcome.runner
        setRecent((prev) => [
          { name: runner.name, bib: runner.bib, shirtSize: runner.shirtSize, time: new Date(), alreadyCheckedIn: outcome.alreadyCheckedIn, via },
          ...prev.slice(0, recentLimit - 1),
        ])
      }
    },
    [recentLimit]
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

      actionBusyRef.current = true
      setBusy(true)
      try {
        const preview = settle(await previewScan(context, qrPayload))
        if (preview) {
          // Stop the camera while staff decide; the next runner restarts it.
          setScannerMode(null)
          setStep({ kind: 'confirm', preview })
          vibrate(60)
        }
      } finally {
        setBusy(false)
        actionBusyRef.current = false
        window.setTimeout(() => {
          scanBusyRef.current = false
        }, 700)
      }
    },
    [context, scannerMode, settle]
  )

  useEffect(() => {
    let cancelled = false
    if (scannerMode && !scannerRef.current) {
      const scanner = new Html5Qrcode('repc-qr-reader')
      scannerRef.current = scanner
      scanner
        .start(
          { facingMode: 'environment' },
          { fps: 10, qrbox: { width: 250, height: 250 } },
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

  const confirm = async (preview: RepcPreview) => {
    if (actionBusyRef.current) return
    actionBusyRef.current = true
    setBusy(true)
    try {
      const outcome = settle(await confirmSelfCheckIn(context, preview.qrPayload))
      if (outcome) {
        record(outcome, 'Self')
        setStep({ kind: 'idle' })
      }
    } finally {
      setBusy(false)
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
    setBusy(true)
    setRepError(null)
    try {
      const result = await representativeCheckIn(context, preview.qrPayload, input, photos)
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
      setBusy(false)
      actionBusyRef.current = false
    }
  }

  const handleManualSearch = async () => {
    if (actionBusyRef.current || !manualSearch || !searchQuery.trim()) return
    actionBusyRef.current = true
    setBusy(true)
    setScanResult(null)
    try {
      record(outcomeFromRpc(await manualSearch(searchQuery)), 'BIB search')
    } catch {
      record({ success: false, message: 'Could not check in this runner', alreadyCheckedIn: false, merch: null })
    } finally {
      setBusy(false)
      actionBusyRef.current = false
    }
  }

  const handleProxyCheckIn = async () => {
    if (actionBusyRef.current || !proxyBib || !proxyCode || !collectorQrPayload) return
    actionBusyRef.current = true
    setBusy(true)
    setScanResult(null)
    try {
      const outcome = settle(
        await consentProxyCheckIn(context, { absentBib: proxyBib, consentCode: proxyCode, collectorQrPayload })
      )
      if (!outcome) return
      record(
        outcome.success && outcome.collectorName
          ? { ...outcome, message: `${outcome.message} · collected by ${outcome.collectorName}` }
          : outcome,
        'Consent code'
      )
      if (outcome.success) {
        setProxyBib('')
        setProxyCode('')
        setCollectorQrPayload('')
      }
    } finally {
      setBusy(false)
      actionBusyRef.current = false
    }
  }

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card className="border-border">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <QrCode className="h-5 w-5" />
            {scannerMode === 'collector' ? 'Collector QR scanner' : 'QR scanner'}
          </CardTitle>
          <CardDescription>
            {scannerMode === 'collector'
              ? "Scan the collector's own Digital BIB QR before proxy collection"
              : 'Scan the QR, then confirm who is collecting the race kit'}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {step.kind === 'idle' && (
            <Button
              onClick={() => toggleScanning('checkin')}
              className="w-full"
              variant={scannerMode === 'checkin' ? 'destructive' : 'default'}
              disabled={busy}
            >
              {scannerMode === 'checkin' ? 'Stop runner scanner' : 'Scan runner QR'}
            </Button>
          )}

          {cameraError && (
            <div className="flex items-center gap-2 rounded-lg bg-destructive/10 p-3 text-sm text-destructive">
              <XCircle className="h-4 w-4 shrink-0" />
              <span>{cameraError}</span>
            </div>
          )}

          {busy && step.kind === 'idle' && <p className="text-sm text-muted-foreground">Checking…</p>}

          {scanning && <div id="repc-qr-reader" className="w-full" />}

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

          {scanResult && step.kind === 'idle' && (
            <div
              role="status"
              className={`flex items-center gap-3 rounded-lg p-4 ${
                scanResult.success ? 'bg-success/10 text-success' : 'bg-destructive/10 text-destructive'
              }`}
            >
              {scanResult.success ? <CheckCircle className="h-5 w-5 shrink-0" /> : <XCircle className="h-5 w-5 shrink-0" />}
              <div>
                <p className="font-medium">{scanResult.message}</p>
                {scanResult.runner && (
                  <div className="text-sm">
                    <p>
                      {scanResult.runner.name} - BIB #{scanResult.runner.bib}
                    </p>
                    {scanResult.runner.shirtSize && (
                      <p>
                        Shirt {scanResult.runner.shirtSize}
                        {typeof scanResult.runner.remainingQty === 'number'
                          ? `, ${scanResult.runner.remainingQty} remaining`
                          : ''}
                      </p>
                    )}
                  </div>
                )}
                {scanResult.merch && <MerchHandoverNote merch={scanResult.merch} />}
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {manualSearch && (
        <Card className="border-border">
          <CardHeader>
            <CardTitle>Manual search</CardTitle>
            <CardDescription>Search by BIB number</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex gap-2">
              <Input
                placeholder="Enter BIB number"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleManualSearch()}
              />
              <Button onClick={handleManualSearch} disabled={busy} aria-label="Check in by BIB">
                <Search className="h-4 w-4" />
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      <Card className="border-border">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Users className="h-5 w-5" />
            Proxy collection
          </CardTitle>
          <CardDescription>Check in using the absent runner&apos;s consent code</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="rounded-md border border-border bg-muted/20 p-3">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-sm font-medium">Collector QR</p>
                <p className="text-xs text-muted-foreground">
                  {collectorQrPayload
                    ? 'Collector QR captured and ready for server validation.'
                    : "Scan the collector's own Digital BIB QR first."}
                </p>
              </div>
              <Badge variant={collectorQrPayload ? 'default' : 'secondary'}>
                {collectorQrPayload ? 'Captured' : 'Required'}
              </Badge>
            </div>
            <Button
              type="button"
              variant={scannerMode === 'collector' ? 'destructive' : 'outline'}
              className="mt-3 w-full"
              onClick={() => toggleScanning('collector')}
              disabled={busy}
            >
              <QrCode className="mr-2 h-4 w-4" />
              {scannerMode === 'collector' ? 'Stop collector scanner' : 'Scan collector QR'}
            </Button>
          </div>
          <div className="space-y-2">
            <Input placeholder="Absent runner BIB number" value={proxyBib} onChange={(e) => setProxyBib(e.target.value)} />
            <Input
              placeholder="Enter consent code"
              value={proxyCode}
              onChange={(e) => setProxyCode(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleProxyCheckIn()}
              className="font-mono text-center text-lg"
              maxLength={6}
            />
          </div>
          <Button
            className="w-full"
            onClick={handleProxyCheckIn}
            disabled={busy || !proxyBib || !proxyCode || !collectorQrPayload}
          >
            {busy ? 'Checking...' : 'Check in (proxy)'}
          </Button>
        </CardContent>
      </Card>

      <Card className="border-border lg:col-span-2">
        <CardHeader>
          <CardTitle>Recent check-ins</CardTitle>
          <CardDescription>Your latest check-ins on this device</CardDescription>
        </CardHeader>
        <CardContent>
          {recent.length > 0 ? (
            <div className="space-y-2">
              {recent.map((checkin, index) => (
                <div key={index} className="flex items-center justify-between rounded-lg bg-secondary p-3">
                  <div>
                    <p className="font-medium">{checkin.name}</p>
                    <p className="text-sm text-muted-foreground">
                      BIB #{checkin.bib}
                      {checkin.shirtSize ? ` | Shirt ${checkin.shirtSize}` : ''}
                      {checkin.via ? ` | ${checkin.via}` : ''}
                    </p>
                  </div>
                  <div className="text-right">
                    <Badge variant={checkin.alreadyCheckedIn ? 'secondary' : 'default'}>
                      {checkin.alreadyCheckedIn ? 'Already in' : 'Checked in'}
                    </Badge>
                    <p className="mt-1 text-xs text-muted-foreground">{checkin.time.toLocaleTimeString()}</p>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="py-4 text-center text-muted-foreground">No check-ins yet</p>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
