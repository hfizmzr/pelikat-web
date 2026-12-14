'use client'

import { useCallback, useEffect, useId, useState } from 'react'
import QRCode from 'qrcode'
import { toast } from 'sonner'
import { Copy, Link2, ShieldAlert } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import {
  SCANNER_LINK_MAX_HOURS,
  SCANNER_LINK_PRESETS,
  scannerLinkState,
  type ScannerLinkRow,
  type ScannerLinkState,
} from '@/lib/repc'

const STATE_BADGE: Record<ScannerLinkState, { label: string; variant: 'default' | 'secondary' | 'destructive' }> = {
  active: { label: 'Active', variant: 'default' },
  expired: { label: 'Expired', variant: 'secondary' },
  revoked: { label: 'Revoked', variant: 'destructive' },
}

function formatTime(iso: string | null) {
  if (!iso) return '—'
  return new Date(iso).toLocaleString('en-MY', { timeZone: 'Asia/Kuala_Lumpur', dateStyle: 'medium', timeStyle: 'short' })
}

/** Create, share and revoke part-timer scanner links for one event (Track 4). */
export function ScannerLinksDialog({ eventId, eventName }: { eventId: string; eventName?: string }) {
  const [open, setOpen] = useState(false)
  const [links, setLinks] = useState<ScannerLinkRow[]>([])
  const [loadError, setLoadError] = useState<string | null>(null)
  const [label, setLabel] = useState('')
  const [preset, setPreset] = useState<string>('12')
  const [customHours, setCustomHours] = useState('48')
  const [creating, setCreating] = useState(false)
  const [revoking, setRevoking] = useState<string | null>(null)
  const [created, setCreated] = useState<{ url: string; qr: string | null; label: string } | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const labelId = useId()
  const hoursId = useId()

  useEffect(() => {
    if (!open) return
    const id = setInterval(() => setNow(Date.now()), 15_000)
    return () => clearInterval(id)
  }, [open])

  const load = useCallback(async () => {
    setLoadError(null)
    try {
      const response = await fetch(`/api/repc/scanner-tokens?event_id=${encodeURIComponent(eventId)}`, { cache: 'no-store' })
      const data = (await response.json()) as { links?: ScannerLinkRow[]; error?: string }
      if (!response.ok) throw new Error(data.error ?? 'Could not load scanner links')
      setLinks(data.links ?? [])
      setNow(Date.now())
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : 'Could not load scanner links')
    }
  }, [eventId])

  const create = async (event: React.FormEvent) => {
    event.preventDefault()
    const hours = preset === 'custom' ? Number(customHours) : Number(preset)
    if (!label.trim()) {
      toast.error('Give the link a name, for example "Booth 2 - Aina".')
      return
    }
    if (!Number.isFinite(hours) || hours < 1 || hours > SCANNER_LINK_MAX_HOURS) {
      toast.error(`Choose between 1 and ${SCANNER_LINK_MAX_HOURS} hours.`)
      return
    }
    setCreating(true)
    try {
      const response = await fetch('/api/repc/scanner-tokens', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ event_id: eventId, label: label.trim(), hours }),
      })
      const data = (await response.json()) as { link?: ScannerLinkRow; url?: string; error?: string }
      if (!response.ok || !data.link || !data.url) throw new Error(data.error ?? 'Could not create the link')
      const qr = await QRCode.toDataURL(data.url, { margin: 1, width: 240 }).catch(() => null)
      setCreated({ url: data.url, qr, label: data.link.label })
      setLinks((prev) => [data.link as ScannerLinkRow, ...prev])
      setNow(Date.now())
      setLabel('')
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not create the link')
    } finally {
      setCreating(false)
    }
  }

  const revoke = async (link: ScannerLinkRow) => {
    setRevoking(link.id)
    try {
      const response = await fetch(`/api/repc/scanner-tokens/${link.id}/revoke`, { method: 'POST' })
      if (!response.ok) throw new Error('Could not revoke the link')
      setLinks((prev) => prev.map((l) => (l.id === link.id ? { ...l, revoked_at: new Date().toISOString() } : l)))
      toast.success(`"${link.label}" revoked. That scanner stops working within a minute.`)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not revoke the link')
    } finally {
      setRevoking(null)
    }
  }

  const copy = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url)
      toast.success('Link copied')
    } catch {
      toast.error('Copy failed. Select the link and copy it manually.')
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (next) void load()
        else setCreated(null)
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline">
          <Link2 className="mr-2 h-4 w-4" />
          Share scanner link
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Part-timer scanner links</DialogTitle>
          <DialogDescription>
            Anyone with a link can check in race kits for {eventName ?? 'this event'} only, without a Pelikat account,
            until it expires or you revoke it.
          </DialogDescription>
        </DialogHeader>

        {created ? (
          <div className="space-y-3 rounded-lg border border-border p-4" aria-label="New scanner link">
            <p className="font-medium">&quot;{created.label}&quot; is ready</p>
            <p className="flex items-start gap-2 text-sm text-muted-foreground">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
              This link is shown only once. Send it to the part-timer now; if it is lost, create a new one.
            </p>
            <div className="flex gap-2">
              <Input readOnly value={created.url} aria-label="Scanner link URL" onFocus={(e) => e.currentTarget.select()} />
              <Button type="button" onClick={() => copy(created.url)}>
                <Copy className="mr-2 h-4 w-4" />
                Copy
              </Button>
            </div>
            {created.qr && (
              // eslint-disable-next-line @next/next/no-img-element -- generated data URL
              <img src={created.qr} alt="QR code of the scanner link" className="h-48 w-48 rounded-md border border-border" />
            )}
            <Button type="button" variant="outline" onClick={() => setCreated(null)}>
              Create another link
            </Button>
          </div>
        ) : (
          <form onSubmit={create} className="grid gap-3 sm:grid-cols-[1fr_auto_auto] sm:items-end">
            <div className="space-y-2">
              <Label htmlFor={labelId}>Link name</Label>
              <Input
                id={labelId}
                value={label}
                maxLength={60}
                placeholder="Booth 2 - Aina"
                onChange={(e) => setLabel(e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label>Valid for</Label>
              <Select value={preset} onValueChange={setPreset}>
                <SelectTrigger className="w-full sm:w-36" aria-label="Valid for">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {SCANNER_LINK_PRESETS.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <Button type="submit" disabled={creating}>
              {creating ? 'Creating…' : 'Create link'}
            </Button>
            {preset === 'custom' && (
              <div className="space-y-2 sm:col-span-3">
                <Label htmlFor={hoursId}>Hours (up to {SCANNER_LINK_MAX_HOURS}, which is 7 days)</Label>
                <Input
                  id={hoursId}
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={SCANNER_LINK_MAX_HOURS}
                  value={customHours}
                  onChange={(e) => setCustomHours(e.target.value)}
                  className="sm:w-36"
                />
              </div>
            )}
          </form>
        )}

        <div className="space-y-2">
          <p className="text-sm font-medium">Links for this event</p>
          {loadError && <p className="text-sm text-destructive">{loadError}</p>}
          {links.length === 0 && !loadError ? (
            <p className="text-sm text-muted-foreground">No scanner links yet.</p>
          ) : (
            <ul className="divide-y divide-border rounded-md border border-border">
              {links.map((link) => {
                const state = scannerLinkState(link, now)
                const badge = STATE_BADGE[state]
                return (
                  <li key={link.id} className="flex flex-wrap items-center justify-between gap-3 p-3">
                    <div className="min-w-0">
                      <p className="flex items-center gap-2 font-medium">
                        <span className="truncate">{link.label}</span>
                        <Badge variant={badge.variant}>{badge.label}</Badge>
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {state === 'revoked' ? `Revoked ${formatTime(link.revoked_at)}` : `Expires ${formatTime(link.expires_at)}`}
                        {' · '}
                        {link.scan_count} {link.scan_count === 1 ? 'scan' : 'scans'}
                        {link.last_used_at ? ` · last used ${formatTime(link.last_used_at)}` : ''}
                      </p>
                    </div>
                    {state === 'active' && (
                      <Button
                        type="button"
                        variant="destructive"
                        size="sm"
                        disabled={revoking === link.id}
                        onClick={() => revoke(link)}
                        aria-label={`Revoke ${link.label}`}
                      >
                        {revoking === link.id ? 'Revoking…' : 'Revoke'}
                      </Button>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
