'use client'

import { Search, Users } from "lucide-react"
import { EmptyState } from '@/components/app/empty-state'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { StatusTag, type StatusTone } from '@/components/ui/status-tag'
import { useMemo, useState } from 'react'
import { cn } from '@/lib/utils'
import { isConfirmedStatus } from '@/lib/registration-status'

export interface RunnerDirectoryRow {
  id: string
  bib_number: string | null
  payment_status: string
  runnerName: string | null
  eventName: string | null
  categoryName: string | null
  bibPrefix: string | null
  isVirtual: boolean
  /** The event is today or later. */
  isUpcoming: boolean
}

export type Pill = 'All' | 'Paid' | 'Pending' | 'No BIB'

// Audit #6: the filter pills (and the search box) were click-silent — wire
// them to actually filter the table below and move the active-pill state.
const PILLS: Pill[] = ['All', 'Paid', 'Pending', 'No BIB']

function matchesPill(row: RunnerDirectoryRow, pill: Pill) {
  switch (pill) {
    case 'Paid':
      return isConfirmedStatus(row.payment_status)
    case 'Pending':
      return row.payment_status === 'pending'
    case 'No BIB':
      // Unpaid and virtual entries never get one, so nothing is missing there.
      return !row.bib_number && !row.isVirtual && isConfirmedStatus(row.payment_status)
    default:
      return true
  }
}

function matchesSearch(row: RunnerDirectoryRow, q: string) {
  if (!q) return true
  const needle = q.toLowerCase()
  return [row.runnerName, row.eventName, row.categoryName, row.bib_number]
    .some(v => (v ?? '').toLowerCase().includes(needle))
}

const MAX_SHOWN = 100

export function RunnerDirectoryTable({
  rows,
  initialPill = 'All',
  upcomingOnly = false,
}: {
  rows: RunnerDirectoryRow[]
  initialPill?: Pill
  /** Start without past events, to match the counts on the Overview. */
  upcomingOnly?: boolean
}) {
  const [pill, setPill] = useState<Pill>(initialPill)
  const [query, setQuery] = useState('')
  const [hidePast, setHidePast] = useState(upcomingOnly)

  const filtered = useMemo(
    () => rows.filter(r => matchesPill(r, pill) && matchesSearch(r, query.trim()) && (!hidePast || r.isUpcoming)),
    [rows, pill, query, hidePast]
  )

  // waived is a confirmed entry (complimentary), so it reads like paid.
  const statusTone: Record<string, StatusTone> = {
    paid: 'success',
    waived: 'success',
    pending: 'warning',
    failed: 'destructive',
    refunded: 'neutral',
  }

  // bib_number usually already carries the category prefix (allocate_bib);
  // only prepend it for legacy numbers that do not.
  const bibOf = (r: RunnerDirectoryRow) =>
    r.bib_number && r.bibPrefix && !r.bib_number.startsWith(r.bibPrefix) ? `${r.bibPrefix}${r.bib_number}` : r.bib_number

  // One row on a wide card. On a narrow one the event moves under the name and the bib above the payment.
  const COLS =
    'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 px-6 @3xl:grid-cols-[32px_minmax(0,1.2fr)_minmax(0,1.4fr)_120px_120px]'
  const isFiltered = query || pill !== 'All' || hidePast

  return (
    <>
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
        <div className="relative flex-1">
          <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            className="h-12 rounded-full bg-card pr-4 pl-11"
            placeholder="Search"
            aria-label="Search by name, bib number, event or category"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <div className="flex h-12 w-fit max-w-full items-center rounded-full bg-card p-1" role="tablist" aria-label="Filter runners">
          {PILLS.map((f) => (
            <button
              key={f}
              type="button"
              role="tab"
              aria-selected={pill === f}
              onClick={() => setPill(f)}
              className="h-10 cursor-pointer rounded-full px-4 text-sm font-medium whitespace-nowrap text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset aria-selected:bg-secondary aria-selected:text-secondary-foreground max-sm:px-3 forced-colors:aria-selected:outline-2"
            >
              {f === 'No BIB' ? 'No bib' : f}
            </button>
          ))}
        </div>
      </div>

      {(hidePast || filtered.length > MAX_SHOWN) && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground">
          {filtered.length > MAX_SHOWN && (
            <p>
              Showing the newest {MAX_SHOWN} of {filtered.length.toLocaleString('en-MY')}. Search to find others.
            </p>
          )}
          {hidePast && (
            <>
              <p>Upcoming events only.</p>
              <Button variant="link" className="px-0" onClick={() => setHidePast(false)}>
                Include past events
              </Button>
            </>
          )}
        </div>
      )}

      {filtered.length > 0 ? (
        <Card className="@container gap-0 py-2">
          <div aria-hidden="true" className={cn(COLS, 'hidden py-2 text-[13px] text-muted-foreground @3xl:grid')}>
            <span className="text-right">#</span>
            <span>Runner</span>
            <span>Event and category</span>
            <span>Bib</span>
            <span>Payment</span>
          </div>
          <ul className="divide-y divide-border">
            {filtered.slice(0, MAX_SHOWN).map((reg, i) => {
              const bib = bibOf(reg)
              const bibText = bib || (reg.isVirtual ? 'Virtual' : 'Not assigned')
              return (
                <li key={reg.id} className={cn(COLS, 'min-h-16 py-3')}>
                  <span className="hidden text-right text-[13px] tabular-nums text-muted-foreground @3xl:block">{i + 1}</span>
                  <div className="flex min-w-0 items-center gap-3">
                    <span
                      aria-hidden="true"
                      className="flex size-9 shrink-0 items-center justify-center rounded-full bg-secondary font-semibold text-secondary-foreground"
                    >
                      {(reg.runnerName || 'U').charAt(0).toUpperCase()}
                    </span>
                    <div className="min-w-0">
                      <span className="block truncate font-medium">{reg.runnerName || 'Unknown runner'}</span>
                      <p className="text-[13px] text-muted-foreground @3xl:hidden">
                        {[reg.eventName, reg.categoryName].filter(Boolean).join(' · ') || '—'}
                      </p>
                    </div>
                  </div>
                  <div className="hidden min-w-0 @3xl:block">
                    <p className="truncate">{reg.eventName || '—'}</p>
                    <p className="truncate text-[13px] text-muted-foreground">{reg.categoryName || '—'}</p>
                  </div>
                  <span className={cn('hidden tabular-nums @3xl:block', bib ? 'font-medium' : 'text-muted-foreground')}>{bibText}</span>
                  <div className="flex flex-col items-end gap-1 @3xl:items-start">
                    <StatusTag status={reg.payment_status} tone={statusTone[reg.payment_status] ?? 'destructive'} />
                    <span className={cn('text-[13px] tabular-nums @3xl:hidden', bib ? 'font-medium' : 'text-muted-foreground')}>{bibText}</span>
                  </div>
                </li>
              )
            })}
          </ul>
        </Card>
      ) : (
        <EmptyState icon={Users} title={isFiltered ? 'No runners match this filter' : 'No runners registered yet'}>
          {isFiltered ? 'Try a different search or filter' : 'Publish an event to start taking registrations'}
        </EmptyState>
      )}
    </>
  )
}
