'use client'

import { useCallback, useEffect, useId, useMemo, useState } from 'react'
import { Clock, Link2Off } from 'lucide-react'
import { PageHeader } from '@/components/app/page-header'
import { BrandMark } from '@/components/brand-mark'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { REPC_SCANNER_TOKEN_HEADER, type RepcLinkStatus } from '@/lib/repc'
import { RepcScanner } from '@/components/repc/repc-scanner'
import { ShirtStock, type ShirtStockRow } from '@/components/repc/shirt-stock'

const STAFF_NAME_KEY = 'pelikat:repc-staff-name'
const POLL_MS = 60_000

type SessionInfo = {
  event: { id: string; name: string; date: string | null }
  label: string
  expires_at: string
  shirt_stock: ShirtStockRow[]
}

type LinkState =
  | { kind: 'loading' }
  | { kind: 'valid'; info: SessionInfo }
  | { kind: 'locked'; status: Exclude<RepcLinkStatus, 'valid'> | 'error'; message: string }

const LOCKED_TITLE: Record<Exclude<RepcLinkStatus, 'valid'> | 'error', string> = {
  invalid: 'This scanner link is not valid',
  expired: 'This scanner link has expired',
  revoked: 'This scanner link was revoked',
  unavailable: 'This scanner link is no longer available',
  error: "Couldn't open the scanner",
}

function timeLeft(expiresAt: string, now: number) {
  const ms = new Date(expiresAt).getTime() - now
  if (ms <= 0) return 'expired'
  const hours = Math.floor(ms / 3_600_000)
  const minutes = Math.floor((ms % 3_600_000) / 60_000)
  if (hours >= 24) return `${Math.floor(hours / 24)}d ${hours % 24}h`
  return hours > 0 ? `${hours}h ${minutes}m` : `${Math.max(1, minutes)}m`
}

export function ScannerLinkClient({ token }: { token: string }) {
  const [state, setState] = useState<LinkState>({ kind: 'loading' })
  const [staffName, setStaffName] = useState(() =>
    typeof window === 'undefined' ? '' : window.sessionStorage.getItem(STAFF_NAME_KEY) ?? ''
  )
  const [now, setNow] = useState(() => Date.now())
  const staffId = useId()

  const lock = useCallback((status: Exclude<RepcLinkStatus, 'valid'> | 'error', message: string) => {
    setState({ kind: 'locked', status, message })
  }, [])

  const refresh = useCallback(async () => {
    try {
      const response = await fetch('/api/repc/scanner-session', {
        headers: { [REPC_SCANNER_TOKEN_HEADER]: token },
        cache: 'no-store',
      })
      const data = (await response.json().catch(() => ({}))) as Partial<SessionInfo> & {
        link_status?: RepcLinkStatus
        message?: string
      }
      if (response.ok && data.link_status === 'valid' && data.event && data.expires_at) {
        setState({ kind: 'valid', info: data as SessionInfo })
        setNow(Date.now())
      } else if (data.link_status && data.link_status !== 'valid') {
        lock(data.link_status, data.message ?? 'Ask the organizer for a new link.')
      } else {
        setState((prev) => (prev.kind === 'valid' ? prev : { kind: 'locked', status: 'error', message: 'Check your connection and reload this page.' }))
      }
    } catch {
      // Keep scanning through a brief network drop; only a first load fails.
      setState((prev) => (prev.kind === 'valid' ? prev : { kind: 'locked', status: 'error', message: 'Check your connection and reload this page.' }))
    }
  }, [lock, token])

  useEffect(() => {
    const first = window.setTimeout(() => void refresh(), 0)
    const poll = window.setInterval(() => void refresh(), POLL_MS)
    const tick = window.setInterval(() => setNow(Date.now()), 30_000)
    return () => {
      window.clearTimeout(first)
      window.clearInterval(poll)
      window.clearInterval(tick)
    }
  }, [refresh])

  const context = useMemo(
    () => ({ eventId: null, scannerToken: token, staffName: staffName.trim() || null }),
    [token, staffName]
  )

  if (state.kind === 'loading') {
    return (
      <main className="mx-auto flex min-h-dvh max-w-3xl items-center justify-center px-4">
        <p className="text-muted-foreground">Opening scanner…</p>
      </main>
    )
  }

  if (state.kind === 'locked') {
    return (
      <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-4 px-6 text-center">
        <Link2Off className="h-10 w-10 text-muted-foreground" />
        <h1 className="text-2xl font-semibold text-balance">{LOCKED_TITLE[state.status]}</h1>
        <p className="text-muted-foreground">{state.message}</p>
      </main>
    )
  }

  const { info } = state
  const left = timeLeft(info.expires_at, now)

  return (
    <main className="mx-auto flex max-w-5xl flex-col gap-5 px-4 py-5">
      <BrandMark />
      <PageHeader
        title={info.event.name}
        description={`REPC scanner · ${info.label}${
          info.event.date
            ? ` · ${new Date(info.event.date).toLocaleDateString('en-MY', { day: 'numeric', month: 'short', year: 'numeric' })}`
            : ''
        }`}
        actions={
          <p className="flex items-center gap-2 text-[14px] text-muted-foreground">
            <Clock className="size-4" aria-hidden="true" />
            {left === 'expired' ? 'This link has expired.' : `Link expires in ${left}`}
          </p>
        }
      />

      <Card className="flex-row flex-wrap items-center gap-x-4 gap-y-2 px-5 py-4">
        <Label htmlFor={staffId}>Your name (shown in the organizer&apos;s log)</Label>
        <Input
          id={staffId}
          value={staffName}
          maxLength={60}
          placeholder="Optional"
          autoComplete="name"
          onChange={(e) => {
            setStaffName(e.target.value)
            window.sessionStorage.setItem(STAFF_NAME_KEY, e.target.value)
          }}
          className="h-12 grow basis-56 sm:max-w-sm"
        />
      </Card>

      <RepcScanner context={context} onLinkLost={lock}>
        <ShirtStock stock={info.shirt_stock} />
      </RepcScanner>
    </main>
  )
}
