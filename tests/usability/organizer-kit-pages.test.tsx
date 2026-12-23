// Covers: FR-23, FR-25 (UC06) — kit collection list on race day, check-in page
// header and shirt counts; guest names in the runners list (UC05).

import type { ReactElement } from 'react'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ counts: null as { confirmed: number; collected: number } | null, tables: {} as Record<string, unknown[]>, error: null as { message: string; code?: string } | null, exportRows: [] as readonly (readonly string[])[] }))

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn() }),
  notFound: () => {
    throw new Error('NOT_FOUND')
  },
}))
const client = vi.hoisted(() => ({ make: () => ({}) as Record<string, unknown> }))
vi.mock('@/lib/supabase/client', () => ({ createClient: () => client.make() }))
vi.mock('@/lib/supabase/server', () => {
  client.make = () => ({
    auth: { getUser: async () => ({ data: { user: { app_metadata: { organizer_id: 'org-1' } } } }) },
    from: (table: string) => {
      const result: { data: unknown[]; error: null; count?: number } = { data: h.tables[table] ?? [], error: null }
      const b: Record<string, unknown> = {
        then: (res: (v: unknown) => void) => Promise.resolve(result).then(res),
        maybeSingle: async () => ({ data: h.error ? null : (h.tables[table]?.[0] ?? null), error: h.error }),
      }
      for (const m of ['select', 'eq', 'in', 'order', 'range']) b[m] = () => b
      // Count queries: confirmed = .in(payment_status), collected = .eq(checked_in).
      if (table === 'registrations' && h.counts) {
        b.in = () => { result.count = h.counts?.confirmed; return b }
        b.eq = (col: string) => { if (col === 'checked_in') result.count = h.counts?.collected; return b }
      }
      return b
    },
  })
  return { createClient: async () => client.make() }
})
vi.mock('@/components/repc/repc-scanner', () => ({
  RepcScanner: ({ children }: { children?: React.ReactNode }) => <div data-testid="scanner">{children}</div>,
}))
vi.mock('@/components/organizer/export-csv-button', () => ({
  ExportCsvButton: (props: { rows: readonly (readonly string[])[] }) => {
    h.exportRows = props.rows
    return null
  },
}))

const { default: KitPage } = await import('@/app/organizer/repc/page')
const { default: CheckinPage } = await import('@/app/organizer/events/[id]/checkin/page')
const { default: RunnersPage } = await import('@/app/organizer/runners/page')

beforeEach(() => {
  h.tables = {}
  h.error = null
  h.counts = null
})
afterEach(() => {
  vi.useRealTimers()
})

describe('Kit collection list', () => {
  const event = { id: 'e1', name: 'KL Night Run', status: 'published', event_date: '2026-12-20', location: 'KL', registrations: [] }
  const at = async (iso: string) => {
    vi.useFakeTimers({ now: new Date(iso), toFake: ['Date'] })
    h.tables = { events: [event] }
    return render((await KitPage()) as ReactElement)
  }

  it.each(['2026-12-20T07:59:00+08:00', '2026-12-20T08:01:00+08:00', '2026-12-20T23:59:00+08:00'])(
    'keeps the event listed all race day (%s)',
    async (iso) => {
      await at(iso)
      expect(screen.getByText('KL Night Run')).toBeInTheDocument()
      expect(screen.getByRole('link', { name: /Open check-in/ })).toHaveAttribute('href', '/organizer/events/e1/checkin')
    }
  )

  it('drops it the day after', async () => {
    await at('2026-12-21T00:01:00+08:00')
    expect(screen.queryByText('KL Night Run')).not.toBeInTheDocument()
    expect(screen.getByText('No upcoming events')).toBeInTheDocument()
  })
})

describe('Check-in page', () => {
  const open = () => CheckinPage({ params: Promise.resolve({ id: 'e1' }) })

  it('says which event it is for and how many shirts are left, in size order', async () => {
    h.tables = {
      events: [{ name: 'KL Night Run', event_date: '2026-12-20' }],
      event_shirt_inventory: [
        { size: 'XL', initial_qty: 5, claimed_qty: 5 },
        { size: 'S', initial_qty: 10, claimed_qty: 3 },
        { size: 'M', initial_qty: 8, claimed_qty: 0 },
      ],
    }
    render((await open()) as ReactElement)
    expect(screen.getByText(/KL Night Run/)).toBeInTheDocument()
    expect(screen.getAllByRole('listitem').map((el) => el.textContent)).toEqual(['S: 7', 'M: 8', 'XL: 0'])
    expect(screen.getByText('Out of XL')).toBeInTheDocument()
  })

  it('shows kits collected out of confirmed runners, and no number at all when the count fails', async () => {
    h.tables = { events: [{ name: 'KL Night Run', event_date: '2026-12-20' }] }
    const view = render((await open()) as ReactElement)
    expect(screen.queryByText('Kits collected')).not.toBeInTheDocument()
    view.unmount()

    h.counts = { confirmed: 1540, collected: 312 }
    render((await open()) as ReactElement)
    expect(screen.getByRole('region', { name: 'Kits collected' })).toHaveTextContent('312of 1,540')
  })

  it('keeps counting while part-timers check runners in on other devices', async () => {
    vi.useFakeTimers()
    h.tables = {
      events: [{ name: 'KL Night Run', event_date: '2026-12-20' }],
      event_shirt_inventory: [{ size: 'M', initial_qty: 8, claimed_qty: 0 }],
    }
    h.counts = { confirmed: 500, collected: 120 }
    render((await open()) as ReactElement)
    const kits = () => screen.getByRole('region', { name: 'Kits collected' })
    expect(kits()).toHaveTextContent('120of 500')

    h.counts = { confirmed: 500, collected: 320 }
    h.tables.event_shirt_inventory = [{ size: 'M', initial_qty: 8, claimed_qty: 6 }]
    await act(() => vi.advanceTimersByTimeAsync(30_000))
    expect(kits()).toHaveTextContent('320of 500')
    expect(screen.getByRole('listitem')).toHaveTextContent('M: 2')

    // A failed read keeps the last good number.
    h.counts = null
    await act(() => vi.advanceTimersByTimeAsync(30_000))
    expect(kits()).toHaveTextContent('320of 500')
  })

  it('404s for an event the organizer cannot see', async () => {
    await expect(open()).rejects.toThrow('NOT_FOUND')
    h.error = { message: 'invalid input syntax for type uuid', code: '22P02' }
    await expect(open()).rejects.toThrow('NOT_FOUND')
  })

  it('keeps the scanner when the event details fail to load', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    h.error = { message: 'statement timeout', code: '57014' }
    render((await open()) as ReactElement)
    expect(screen.getByTestId('scanner')).toBeInTheDocument()
    expect(screen.getByText(/Could not load the event details/)).toBeInTheDocument()
    expect(log).toHaveBeenCalled()
    log.mockRestore()
  })
})

describe('Runners list', () => {
  it('shows the invited name of a guest without an account, on screen and in the CSV', async () => {
    h.tables = {
      registrations: [
        {
          id: 'r1', bib_number: 'PHV-02', payment_status: 'waived', checked_in: false, created_at: '2026-12-01T00:00:00Z',
          runner_id: null, guest_name: 'Datin Vip', events: { name: 'Putrajaya' }, race_categories: { name: 'VIP', bib_prefix: 'PHV-' },
        },
      ],
    }
    render((await RunnersPage({})) as ReactElement)
    expect(screen.getByText('Datin Vip')).toBeInTheDocument()
    expect(screen.queryByText('Unknown runner')).not.toBeInTheDocument()
    expect(h.exportRows[0][1]).toBe('Datin Vip')
  })
})

describe('Runners list opened from the Overview', () => {
  it.each([
    ['pending', 'Pending'],
    ['no-bib', 'No bib'],
    ['something-else', 'All'],
  ])('?filter=%s starts on "%s"', async (filter, tab) => {
    render((await RunnersPage({ searchParams: Promise.resolve({ filter }) })) as ReactElement)
    expect(screen.getByRole('tab', { selected: true })).toHaveTextContent(tab)
  })
})

describe('Runners list matches the Overview counts', () => {
  const reg = (id: string, over: Record<string, unknown> = {}, event: Record<string, unknown> = {}) => ({
    id, bib_number: 'A1', payment_status: 'paid', checked_in: false, created_at: '2026-12-01T00:00:00Z', runner_id: null, guest_name: id,
    events: { name: 'Race', event_date: '2099-01-01', event_type: 'physical', ...event }, race_categories: { name: '10K', bib_prefix: null },
    ...over,
  })
  const openWith = async (filter: string | undefined, rows: unknown[]) => {
    h.tables = { registrations: rows }
    render((await RunnersPage({ searchParams: Promise.resolve({ filter }) })) as ReactElement)
  }
  const names = () => screen.queryAllByRole('listitem').map((li) => li.querySelector('span.truncate')?.textContent)

  it('finds unpaid entries older than the newest 100, and past ones on request', async () => {
    await openWith('pending', [
      ...Array.from({ length: 150 }, (_, i) => reg(`paid-${i}`)),
      reg('old-unpaid', { payment_status: 'pending', bib_number: null }),
      reg('past-unpaid', { payment_status: 'pending', bib_number: null }, { event_date: '2020-01-01' }),
    ])
    expect(names()).toEqual(['old-unpaid'])
    fireEvent.click(screen.getByRole('button', { name: 'Include past events' }))
    expect(names()).toEqual(['old-unpaid', 'past-unpaid'])
  })

  it('lists only entries that should have a bib', async () => {
    await openWith('no-bib', [
      reg('missing', { bib_number: null }),
      reg('unpaid', { bib_number: null, payment_status: 'pending' }),
      reg('virtual', { bib_number: null }, { event_type: 'virtual' }),
      reg('has-one'),
    ])
    expect(names()).toEqual(['missing'])
  })

  it('draws 100 rows at most and says so; search reaches the rest', async () => {
    await openWith(undefined, Array.from({ length: 150 }, (_, i) => reg(`runner-${i}`)))
    expect(names()).toHaveLength(100)
    expect(screen.getByText(/Showing the newest 100 of 150/)).toBeInTheDocument()
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'runner-149' } })
    expect(names()).toEqual(['runner-149'])
  })
})
