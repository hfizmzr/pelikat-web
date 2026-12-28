'use client'

import { StatusTag } from '@/components/ui/status-tag'
import { useState, useEffect, useCallback } from 'react'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Download, LoaderCircle, Pencil, RefreshCw, Search, SearchX, X } from "lucide-react"
import { AdminCard, WIDE } from '@/components/admin/admin-card'
import { EmptyState } from '@/components/app/empty-state'
import { PageHeader } from '@/components/app/page-header'
import { StatTile } from '@/components/app/stat-tile'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { toast } from 'sonner'
import { rowsToCsv } from '@/lib/utils'
import { formatMoment, malaysiaToday } from '@/lib/event-dates'

interface Registration {
  id: string
  bib_number: string
  payment_status: 'paid' | 'pending' | 'refunded' | 'waived'
  checked_in: boolean
  checked_in_at: string | null
  created_at: string
  events: { id: string; name: string } | null
  race_categories: { id: string; name: string; price: number } | null
  runner_profiles: { id: string; full_name: string; phone: string; gender: string; t_shirt_size: string } | null
  organizers: { id: string; name: string; slug: string } | null
}

interface EventItem {
  id: string
  name: string
}

interface Metrics {
  total: number
  paid: number
  checkedIn: number
  pending: number
}

// ─── CSV Export Helper ────────────────────────────────────────────────────────
function exportRegistrationsToCSV(regs: Registration[]) {
  const headers = ['BIB Number', 'Runner Name', 'Event', 'Category', 'Price (RM)', 'Payment Status', 'Checked In', 'Check-In Date', 'Registration Date']
  const rows = regs.map((r) => [
    r.bib_number || '',
    r.runner_profiles?.full_name || 'Anonymous',
    r.events?.name || '',
    r.race_categories?.name || '',
    r.race_categories?.price ?? 0,
    r.payment_status,
    r.checked_in ? 'YES' : 'NO',
    r.checked_in_at ? new Date(r.checked_in_at).toISOString() : '',
    new Date(r.created_at).toISOString(),
  ])

  const csv = rowsToCsv(headers, rows)
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `registrations-${malaysiaToday()}.csv`
  a.click()
  URL.revokeObjectURL(url)
}

export default function AdminRegistrationsPage() {
  const [registrations, setRegistrations] = useState<Registration[]>([])
  const [events, setEvents] = useState<EventItem[]>([])
  const [loading, setLoading] = useState(true)
  const [updatingId, setUpdatingId] = useState<string | null>(null)
  const [exporting, setExporting] = useState(false)

  // Edit BIB Modal state
  const [editBibOpen, setEditBibOpen] = useState(false)
  const [selectedReg, setSelectedReg] = useState<Registration | null>(null)
  const [newBib, setNewBib] = useState('')
  const [savingBib, setSavingBib] = useState(false)

  // Filters & Pagination
  const [search, setSearch] = useState('')
  const [selectedEvent, setSelectedEvent] = useState('all')
  const [selectedPayment, setSelectedPayment] = useState('all')
  const [selectedCheckIn, setSelectedCheckIn] = useState('all')
  const [page, setPage] = useState(1)
  const [totalPages, setTotalPages] = useState(1)
  const [totalCount, setTotalCount] = useState(0)
  const [metrics, setMetrics] = useState<Metrics>({ total: 0, paid: 0, checkedIn: 0, pending: 0 })

  const fetchRegistrations = useCallback(async () => {
    setLoading(true)
    try {
      const params = new URLSearchParams()
      if (search.trim()) params.set('search', search.trim())
      if (selectedEvent !== 'all') params.set('event_id', selectedEvent)
      if (selectedPayment !== 'all') params.set('payment_status', selectedPayment)
      if (selectedCheckIn !== 'all') params.set('checked_in', selectedCheckIn)
      params.set('page', String(page))
      params.set('limit', '20')

      const res = await fetch(`/api/admin/registrations?${params.toString()}`)
      const json = await res.json()
      if (json.success) {
        setRegistrations(json.data)
        setTotalPages(json.pagination.totalPages || 1)
        setTotalCount(json.pagination.totalCount || 0)
        setMetrics(json.metrics)
        if (json.events) setEvents(json.events)
      } else {
        toast.error(json.error || 'Failed to fetch registrations')
      }
    } catch {
      toast.error('Network error loading registrations')
    } finally {
      setLoading(false)
    }
  }, [search, selectedEvent, selectedPayment, selectedCheckIn, page])

  useEffect(() => {
    fetchRegistrations()
  }, [fetchRegistrations])

  // Quick Check-in toggle mutation
  const handleToggleCheckIn = async (reg: Registration) => {
    setUpdatingId(reg.id)
    try {
      const newStatus = !reg.checked_in
      const res = await fetch('/api/admin/registrations', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: reg.id,
          checked_in: newStatus,
        }),
      })
      const json = await res.json()
      if (json.success) {
        toast.success(newStatus ? `BIB #${reg.bib_number} checked in` : `BIB #${reg.bib_number} check-in reverted`)
        setRegistrations((prev) =>
          prev.map((r) => (r.id === reg.id ? { ...r, checked_in: newStatus, checked_in_at: newStatus ? new Date().toISOString() : null } : r))
        )
        setMetrics((prev) => ({
          ...prev,
          checkedIn: newStatus ? prev.checkedIn + 1 : prev.checkedIn - 1,
        }))
      } else {
        toast.error(json.error || 'Failed to update check-in status')
      }
    } catch {
      toast.error('Network error during check-in')
    } finally {
      setUpdatingId(null)
    }
  }

  // Edit BIB Number mutation
  const handleSaveBib = async () => {
    if (!selectedReg || !newBib.trim()) return
    setSavingBib(true)
    try {
      const res = await fetch('/api/admin/registrations', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: selectedReg.id,
          bib_number: newBib.trim(),
        }),
      })
      const json = await res.json()
      if (json.success) {
        toast.success(`BIB updated to #${newBib.trim()}`)
        setRegistrations((prev) =>
          prev.map((r) => (r.id === selectedReg.id ? { ...r, bib_number: newBib.trim() } : r))
        )
        setEditBibOpen(false)
      } else {
        toast.error(json.error || 'Failed to update BIB number')
      }
    } catch {
      toast.error('Network error updating BIB')
    } finally {
      setSavingBib(false)
    }
  }

  const handleExportCSV = async () => {
    setExporting(true)
    try {
      exportRegistrationsToCSV(registrations)
      toast.success('Registration ledger exported')
    } finally {
      setExporting(false)
    }
  }

  const checkInRate = metrics.total > 0 ? Math.round((metrics.checkedIn / metrics.total) * 100) : 0

  const metricCards = [
    { label: 'Total registrations', value: metrics.total.toLocaleString() },
    { label: 'Confirmed athletes', value: metrics.paid.toLocaleString() },
    { label: 'Checked in', value: metrics.checkedIn.toLocaleString(), unit: `(${checkInRate}%)` },
    { label: 'Pending payment', value: metrics.pending.toLocaleString() },
  ]

  const registered = (reg: Registration) =>
    formatMoment(reg.created_at, { day: 'numeric', month: 'short', year: 'numeric' })

  const checkInTag = (reg: Registration, className?: string) => (
    <StatusTag tone={reg.checked_in ? 'success' : 'neutral'} className={className}>
      {reg.checked_in ? 'Checked in' : 'Not checked in'}
    </StatusTag>
  )

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="Registrations"
        description="Every registration across all organizers, with bib numbers and check-in"
        actions={
          <>
            <Button variant="outline" onClick={fetchRegistrations} disabled={loading}>
              <RefreshCw aria-hidden="true" className={loading ? 'animate-spin' : undefined} />
              Refresh
            </Button>
            <Button onClick={handleExportCSV} disabled={exporting || registrations.length === 0}>
              <Download aria-hidden="true" />
              Export CSV
            </Button>
          </>
        }
      />

      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        {metricCards.map((m) => (
          <StatTile key={m.label} label={m.label} value={m.value} unit={m.unit} />
        ))}
      </div>

      <AdminCard
        title="Live registrations ledger"
        action={
          <span className="text-sm tabular-nums text-muted-foreground">
            Showing {registrations.length} of {totalCount} total
          </span>
        }
      >
        <div className="flex flex-wrap items-center gap-2 px-6 pb-2">
          <div className="relative min-w-56 flex-1">
            <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-4 size-[18px] -translate-y-1/2 text-muted-foreground" />
            <Input
              aria-label="Search registrations"
              placeholder="Search BIB number or athlete..."
              value={search}
              onChange={(e) => {
                setSearch(e.target.value)
                setPage(1)
              }}
              className="pl-11"
            />
          </div>

          <Select
            value={selectedEvent}
            onValueChange={(val) => {
              setSelectedEvent(val)
              setPage(1)
            }}
          >
            <SelectTrigger aria-label="Event" className="w-full sm:w-48">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All events</SelectItem>
              {events.map((e) => (
                <SelectItem key={e.id} value={e.id}>{e.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select
            value={selectedPayment}
            onValueChange={(val) => {
              setSelectedPayment(val)
              setPage(1)
            }}
          >
            <SelectTrigger aria-label="Payment" className="min-w-36 flex-1 sm:w-40 sm:flex-none">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All payments</SelectItem>
              <SelectItem value="paid">Paid</SelectItem>
              <SelectItem value="pending">Pending</SelectItem>
              <SelectItem value="refunded">Refunded</SelectItem>
            </SelectContent>
          </Select>

          <Select
            value={selectedCheckIn}
            onValueChange={(val) => {
              setSelectedCheckIn(val)
              setPage(1)
            }}
          >
            <SelectTrigger aria-label="Check-in" className="min-w-36 flex-1 sm:w-40 sm:flex-none">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All check-ins</SelectItem>
              <SelectItem value="true">Checked in</SelectItem>
              <SelectItem value="false">Not checked in</SelectItem>
            </SelectContent>
          </Select>

          {(search || selectedEvent !== 'all' || selectedPayment !== 'all' || selectedCheckIn !== 'all') && (
            <Button
              variant="ghost"
              onClick={() => {
                setSearch('')
                setSelectedEvent('all')
                setSelectedPayment('all')
                setSelectedCheckIn('all')
                setPage(1)
              }}
            >
              <X aria-hidden="true" />
              Clear
            </Button>
          )}
        </div>

        {loading ? (
          <div role="status" className="flex flex-col items-center gap-2 py-12 text-sm text-muted-foreground">
            <LoaderCircle aria-hidden="true" className="size-6 animate-spin" />
            Loading participant records...
          </div>
        ) : registrations.length === 0 ? (
          <EmptyState icon={SearchX} title="No registrations found">
            No registrations matching the active criteria
          </EmptyState>
        ) : (
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className={`${WIDE} pl-6`}>BIB</TableHead>
                <TableHead className="@max-3xl:pl-6">Athlete</TableHead>
                <TableHead className={WIDE}>Event & category</TableHead>
                <TableHead className={WIDE}>Payment</TableHead>
                <TableHead className={WIDE}>Check-in status</TableHead>
                <TableHead className={WIDE}>Date</TableHead>
                <TableHead className={`${WIDE} pr-6 text-right`}>Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {registrations.map((reg) => (
                // On narrow cards: the athlete on top, bib and button on one line below.
                <TableRow key={reg.id} className="@max-3xl:grid @max-3xl:grid-cols-[1fr_auto]">
                  <TableCell className="pr-0 pl-6 @max-3xl:order-1 @max-3xl:pt-0">
                    <div className="flex items-center">
                      <span className="mr-1 text-muted-foreground @3xl:hidden">Bib</span>
                      <span className={reg.bib_number ? 'font-medium tabular-nums' : 'text-muted-foreground'}>
                        {reg.bib_number || 'Not assigned'}
                      </span>
                      <Button
                        variant="ghost"
                        size="icon"
                        title="Reassign BIB"
                        aria-label="Reassign BIB"
                        onClick={() => {
                          setSelectedReg(reg)
                          setNewBib(reg.bib_number || '')
                          setEditBibOpen(true)
                        }}
                      >
                        <Pencil aria-hidden="true" />
                      </Button>
                    </div>
                  </TableCell>
                  <TableCell className="whitespace-normal @max-3xl:col-span-2 @max-3xl:px-6">
                    <p className="font-medium wrap-anywhere">{reg.runner_profiles?.full_name || 'Anonymous runner'}</p>
                    {reg.runner_profiles?.phone && (
                      <p className="text-[13px] tabular-nums text-muted-foreground">
                        {reg.runner_profiles.phone} · Size {reg.runner_profiles.t_shirt_size || 'M'}
                      </p>
                    )}
                    <div className="text-[13px] text-muted-foreground @3xl:hidden">
                      <p className="wrap-anywhere">
                        {reg.events?.name || '—'} · {reg.race_categories?.name || 'General'} · RM {(reg.race_categories?.price ?? 0).toFixed(2)}
                      </p>
                      <p>{registered(reg)}</p>
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        <StatusTag status={reg.payment_status} />
                        {checkInTag(reg)}
                      </div>
                    </div>
                  </TableCell>
                  <TableCell className={`${WIDE} whitespace-normal`}>
                    <p className="wrap-anywhere">{reg.events?.name || '—'}</p>
                    <p className="text-[13px] text-muted-foreground">
                      {reg.race_categories?.name || 'General'} · RM {(reg.race_categories?.price ?? 0).toFixed(2)}
                    </p>
                  </TableCell>
                  <TableCell className={WIDE}>
                    <StatusTag status={reg.payment_status} />
                  </TableCell>
                  <TableCell className={WIDE}>{checkInTag(reg)}</TableCell>
                  <TableCell className={`${WIDE} tabular-nums text-muted-foreground`}>{registered(reg)}</TableCell>
                  <TableCell className="pr-6 text-right @max-3xl:order-2 @max-3xl:pt-0">
                    <Button variant="outline" onClick={() => handleToggleCheckIn(reg)} disabled={updatingId === reg.id}>
                      {updatingId === reg.id && <LoaderCircle aria-hidden="true" className="animate-spin" />}
                      {reg.checked_in ? 'Undo' : 'Check in'}
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}

        {totalPages > 1 && (
          <div className="flex flex-wrap items-center justify-between gap-3 px-6 pb-3 text-sm text-muted-foreground">
            <span>Page {page} of {totalPages}</span>
            <div className="flex items-center gap-2">
              <Button variant="outline" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>
                Previous
              </Button>
              <Button variant="outline" disabled={page >= totalPages} onClick={() => setPage((p) => Math.min(totalPages, p + 1))}>
                Next
              </Button>
            </div>
          </div>
        )}
      </AdminCard>

      <Dialog open={editBibOpen} onOpenChange={setEditBibOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reassign race BIB</DialogTitle>
            <DialogDescription>
              Update the assigned BIB number for athlete {selectedReg?.runner_profiles?.full_name || 'Anonymous'}.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-2">
            <Label htmlFor="new-bib">New BIB number</Label>
            <Input id="new-bib" value={newBib} onChange={(e) => setNewBib(e.target.value)} placeholder="e.g. 1042" />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditBibOpen(false)}>
              Cancel
            </Button>
            <Button onClick={handleSaveBib} disabled={savingBib || !newBib.trim()}>
              {savingBib && <LoaderCircle aria-hidden="true" className="animate-spin" />}
              Save BIB
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
