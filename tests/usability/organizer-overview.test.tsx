// Covers: UC05 organizer Overview — next race, places filled, needs your
// attention, registrations per day; counts, Malaysian dates and failed reads.

import { fireEvent, render, screen, within } from '@testing-library/react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AttentionCard, NextRaceCard, PlacesFilledCard, RecentRegistrationsCard, RegistrationsPerDayCard } from '@/components/organizer/overview'
import { getAttentionItems, getNextRace, getRecentRegistrations, getRegistrationsPerDay } from '@/lib/organizer-overview'
import { daysUntil, lastDays } from '@/lib/event-dates'

const push = vi.hoisted(() => vi.fn())
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }))
const { CommandPalette } = await import('@/components/organizer/command-palette')

type Result = { data?: unknown; count?: number; error?: { message: string } | null }
type Call = { table: string; filters: string[] }

/** Answers each query from its table and filters, and keeps them for checking. */
function fakeDb(answer: (call: Call) => Result) {
  const calls: Call[] = []
  const db = {
    from: (table: string) => {
      const call: Call = { table, filters: [] }
      calls.push(call)
      const settle = async () => ({ data: null, error: null, ...answer(call) })
      const b: Record<string, unknown> = {
        then: (ok: (v: unknown) => void, fail: (e: unknown) => void) => settle().then(ok, fail),
        maybeSingle: settle,
      }
      for (const m of ['select', 'eq', 'in', 'is', 'not', 'gte', 'lt', 'order', 'limit', 'range']) {
        b[m] = (...args: unknown[]) => {
          call.filters.push([m, ...args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a)))].join(' '))
          return b
        }
      }
      return b
    },
  }
  return { db: db as unknown as SupabaseClient, calls }
}

const TODAY = '2026-12-23'
const kindOf = (c: Call) =>
  c.table === 'events' ? 'results' : c.filters.some((f) => f.includes('pending')) ? 'payment' : 'bib'

let log: ReturnType<typeof vi.spyOn>
beforeEach(() => {
  log = vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  log.mockRestore()
  vi.useRealTimers()
})

describe('dates', () => {
  it('counts whole Malaysian days and lists every day', () => {
    expect(daysUntil('2027-01-24', TODAY)).toBe(32)
    expect(daysUntil(TODAY, TODAY)).toBe(0)
    expect(daysUntil('2026-12-20', TODAY)).toBe(-3)
    expect(lastDays(3, '2027-01-01')).toEqual(['2026-12-30', '2026-12-31', '2027-01-01'])
  })
})

describe('needs your attention', () => {
  const attention = (results: Record<string, Result>) => fakeDb((c) => results[kindOf(c)] ?? { count: 0, data: [] })

  it('lists what is waiting, with links', async () => {
    const { db } = attention({
      payment: { count: 64, data: [{ created_at: '2026-12-14T03:00:00Z' }] },
      bib: { count: 1 },
      results: { count: 1, data: [{ id: 'e9', name: 'Putrajaya', event_date: '2026-12-20' }] },
    })
    expect(await getAttentionItems(db, 'org-1', TODAY)).toEqual([
      { kind: 'payment', title: '64 entries awaiting payment', description: 'Oldest registered 9 days ago', href: '/organizer/runners?filter=pending' },
      { kind: 'bib', title: '1 paid runner has no bib', description: 'Ask Pelikat to assign it before kit collection', href: '/organizer/runners?filter=no-bib' },
      { kind: 'results', title: 'Publish Putrajaya results', description: 'Finished on 20 Dec', href: '/organizer/events/e9' },
    ])
  })

  it('leaves out lines with nothing to do, and says when all is done', async () => {
    const { db } = attention({ bib: { count: 2 } })
    expect((await getAttentionItems(db, 'org-1', TODAY))?.map((i) => i.kind)).toEqual(['bib'])
    const items = await getAttentionItems(attention({}).db, 'org-1', TODAY)
    render(<AttentionCard items={items} />)
    expect(screen.getByText("You're all caught up")).toBeInTheDocument()
  })

  it('only counts this organizer, races still ahead, and never virtual events for bibs', async () => {
    const { db, calls } = attention({})
    await getAttentionItems(db, 'org-1', TODAY)
    for (const c of calls) expect(c.filters).toContain('eq organizer_id org-1')
    const byKind = Object.fromEntries(calls.map((c) => [kindOf(c), c.filters]))
    expect(byKind.payment).toContain(`gte events.event_date ${TODAY}`)
    expect(byKind.bib).toEqual(expect.arrayContaining([
      'eq events.event_type physical', 'is bib_number null', 'in payment_status ["paid","waived"]', `gte events.event_date ${TODAY}`,
    ]))
    expect(byKind.results).toEqual(expect.arrayContaining([
      `lt event_date ${TODAY}`, 'not results_published is true', 'in status ["published","closed"]',
    ]))
  })

  it.each(['payment', 'bib', 'results'])('never claims all clear when the %s check fails', async (kind) => {
    const { db } = attention({ [kind]: { error: { message: 'timeout' } } })
    const items = await getAttentionItems(db, 'org-1', TODAY)
    expect(items).toBeNull()
    render(<AttentionCard items={items} />)
    expect(screen.queryByText("You're all caught up")).not.toBeInTheDocument()
    expect(screen.getByText(/Could not check right now/)).toBeInTheDocument()
  })
})

describe('next race and places filled', () => {
  const event = {
    id: 'e1', name: 'JB Ultra', event_date: '2027-01-24', location: 'Johor Bahru', event_type: 'physical',
    race_categories: [
      { id: 'full', name: 'Full Marathon', max_slots: 1500 },
      { id: 'half', name: 'Half Marathon', max_slots: 700 },
      { id: 'pacer', name: 'Pacer', max_slots: 20 },
    ],
  }
  const taken: Record<string, number> = { full: 1200, half: 638, pacer: 20 }
  const withEvent = (e: unknown) =>
    fakeDb((c) => c.table === 'events' ? { data: e } : { count: taken[c.filters.find((f) => f.startsWith('eq category_id'))!.split(' ')[2]] })

  it('counts every held place in the database, past the 1,000 rows a read returns', async () => {
    const { db } = withEvent(event)
    const { race } = await getNextRace(db, 'org-1', TODAY)
    expect(race).toMatchObject({ daysToGo: 32, isVirtual: false })
    render(<PlacesFilledCard raceId="e1" categories={race!.categories} />)
    const card = screen.getByRole('region', { name: 'Places filled' })
    expect(card).toHaveTextContent('1,858of 2,220 places')
    // fullest first
    expect(within(card).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'PacerFull', 'Half Marathon62 left', 'Full Marathon1,200 / 1,500',
    ])
  })

  it('offers check-in for a physical race, not for a virtual one', async () => {
    const { race } = await getNextRace(withEvent(event).db, 'org-1', TODAY)
    const view = render(<NextRaceCard race={race} failed={false} />)
    expect(screen.getByText('days to go')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Check-in' })).toHaveAttribute('href', '/organizer/events/e1/checkin')
    view.rerender(<NextRaceCard race={{ ...race!, isVirtual: true, daysToGo: 0 }} failed={false} />)
    expect(screen.queryByRole('link', { name: 'Check-in' })).not.toBeInTheDocument()
    expect(screen.getByText('Today')).toBeInTheDocument()
  })

  it('copes with no race, no categories, no limit and failed reads', async () => {
    expect(await getNextRace(fakeDb(() => ({ data: null })).db, 'org-1', TODAY)).toEqual({ race: null, failed: false })
    expect(await getNextRace(fakeDb(() => ({ error: { message: 'x' } })).db, 'org-1', TODAY)).toEqual({ race: null, failed: true })
    const failedCount = fakeDb((c) => (c.table === 'events' ? { data: event } : { error: { message: 'x' } }))
    expect((await getNextRace(failedCount.db, 'org-1', TODAY)).race?.categories).toBeNull()

    const view = render(<NextRaceCard race={null} failed={false} />)
    expect(screen.getByText('No upcoming race')).toBeInTheDocument()
    view.rerender(<PlacesFilledCard raceId="e1" categories={[]} />)
    expect(screen.getByRole('link', { name: 'Add categories' })).toBeInTheDocument()
    view.rerender(<PlacesFilledCard raceId="e1" categories={[{ id: 'a', name: 'Fun Run', filled: 7, maxSlots: null }]} />)
    expect(screen.getByText('7, no limit')).toBeInTheDocument()
    view.rerender(<PlacesFilledCard raceId="e1" categories={null} />)
    expect(screen.getByText(/Could not load the numbers/)).toBeInTheDocument()
  })
})

describe('registrations per day', () => {
  it('uses Malaysian days, keeps quiet days and reads past the first 1,000 rows', async () => {
    const rows = [
      // 23 Dec 00:30 in Malaysia, still 22 Dec in UTC
      ...Array.from({ length: 1000 }, () => ({ created_at: '2026-12-22T16:30:00Z' })),
      { created_at: '2026-12-10T01:00:00Z' },
    ]
    const { db, calls } = fakeDb((c) => {
      const [, from, to] = c.filters.find((f) => f.startsWith('range'))!.split(' ').map(Number)
      return { data: rows.slice(from, to + 1) }
    })
    const days = await getRegistrationsPerDay(db, 'org-1', TODAY)
    expect(calls).toHaveLength(2)
    expect(calls[0].filters).toContain('gte created_at 2026-12-09T16:00:00.000Z')
    expect(days).toHaveLength(14)
    expect(days?.[0]).toEqual({ date: '2026-12-10', count: 1 })
    expect(days?.[12]).toEqual({ date: '2026-12-22', count: 0 })
    expect(days?.[13]).toEqual({ date: TODAY, count: 1000 })

    render(<RegistrationsPerDayCard days={days} />)
    expect(screen.getByRole('heading', { name: '1,001 registrations in the last 14 days' })).toBeInTheDocument()
    expect(screen.getByRole('img')).toHaveAccessibleName('Registrations per day, 10 Dec to 23 Dec. Highest on 23 Dec with 1,000.')
  })

  it('tells an empty fortnight from a failed read', async () => {
    const empty = await getRegistrationsPerDay(fakeDb(() => ({ data: [] })).db, 'org-1', TODAY)
    const view = render(<RegistrationsPerDayCard days={empty} />)
    expect(screen.getByText('No registrations in the last 14 days')).toBeInTheDocument()
    const failed = await getRegistrationsPerDay(fakeDb(() => ({ error: { message: 'x' } })).db, 'org-1', TODAY)
    view.rerender(<RegistrationsPerDayCard days={failed} />)
    expect(screen.getByText(/Could not load the numbers/)).toBeInTheDocument()
  })
})

describe('recent registrations', () => {
  it('names invited guests and shows why a virtual entry has no bib', async () => {
    const row = {
      payment_status: 'waived', created_at: '2026-12-22T16:30:00Z', runner_id: null, bib_number: null, race_categories: { name: 'VIP' },
    }
    const { db } = fakeDb(() => ({
      data: [
        { ...row, id: '1', guest_name: 'Datin Vip', events: { name: 'Putrajaya', event_type: 'physical' } },
        { ...row, id: '2', guest_name: null, events: { name: '100K', event_type: 'virtual' } },
      ],
    }))
    render(<RecentRegistrationsCard rows={await getRecentRegistrations(db, 'org-1')} />)
    const [, first, second] = screen.getAllByRole('row')
    expect(first).toHaveTextContent('Datin Vip')
    expect(first).toHaveTextContent('Not assigned')
    expect(first).toHaveTextContent('23 Dec')
    expect(second).toHaveTextContent('Unknown runner')
    expect(within(second).getByText('Virtual')).toBeInTheDocument()
  })
})

describe('find a page', () => {
  it('opens with Ctrl+K, filters, and goes to the first match on Enter', () => {
    render(<CommandPalette />)
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true })
    const input = screen.getByRole('textbox', { name: 'Find a page' })
    fireEvent.change(input, { target: { value: 'fin' } })
    expect(screen.getByRole('button', { name: 'Go to finance' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Go to merch' })).not.toBeInTheDocument()
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(push).toHaveBeenCalledWith('/organizer/financial')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })
})
