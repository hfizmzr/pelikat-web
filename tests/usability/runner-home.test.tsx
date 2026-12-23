import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { raceSteps, stepsHeading, upcomingRaces, type HomeRegistration, type UpcomingRace } from '@/lib/runner-home'

const h = vi.hoisted(() => ({ tables: {} as Record<string, { data: unknown; error?: unknown }> }))

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: 'user-1' } } }) },
    from: (table: string) => {
      // Filtering by event reads '<table>:<event id>', so a test can answer it on its own.
      let key = table
      const result = () => ({ data: null, error: null, count: 0, ...h.tables[key] })
      const b = {
        select: () => b,
        eq: (column: string, value: string) => {
          if (column === 'event_id') key = `${table}:${value}`
          return b
        },
        is: () => b,
        single: async () => result(),
        maybeSingle: async () => result(),
        then: (resolve: (v: unknown) => unknown) => Promise.resolve(result()).then(resolve),
      }
      return b
    },
  }),
}))
vi.mock('@/components/notifications/notification-bell', () => ({ NotificationBell: () => null }))

import RunnerDashboard from '@/app/runner/page'

const TODAY = '2026-12-23'

function reg(id: string, over: Partial<HomeRegistration> = {}, event: Partial<UpcomingRace['events']> = {}): UpcomingRace {
  return {
    id,
    bib_number: 'KL-001',
    payment_status: 'paid',
    checked_in: false,
    race_categories: { name: '10K', price: 50 },
    ...over,
    events: {
      id: `evt-${id}`,
      name: `Race ${id}`,
      event_date: '2027-01-18',
      status: 'published',
      event_type: 'physical',
      target_distance_km: null,
      ...event,
    },
  }
}

describe('upcomingRaces', () => {
  it('puts the soonest race first, whatever order the runner signed up in', () => {
    const races = upcomingRaces([reg('april', {}, { event_date: '2027-04-18' }), reg('january')], TODAY)
    expect(races.map((r) => r.id)).toEqual(['january', 'april'])
  })

  it('keeps a race on race day and when registration has closed, drops past, draft and refunded ones', () => {
    const races = upcomingRaces(
      [
        reg('today', {}, { event_date: TODAY, status: 'closed' }),
        reg('yesterday', {}, { event_date: '2026-12-22' }),
        reg('draft', {}, { status: 'draft' }),
        reg('refunded', { payment_status: 'refunded' }),
        { ...reg('hidden'), events: null },
      ],
      TODAY,
    )
    expect(races.map((r) => r.id)).toEqual(['today'])
  })
})

describe('raceSteps', () => {
  const left = (race: UpcomingRace, km = 0) => raceSteps(race, km).filter((s) => !s.done).map((s) => s.key)

  it('unpaid: everything is left, and only paying can be done now', () => {
    const steps = raceSteps(reg('a', { payment_status: 'pending', bib_number: null }), 0)
    expect(steps.map((s) => s.done)).toEqual([false, false, false])
    expect(steps.filter((s) => s.href).map((s) => s.href)).toEqual(['/runner/events/evt-a/payment'])
    expect(stepsHeading(steps, false)).toBe('Three steps left before race day')
  })

  it('paid with a bib: only the kit is left; collected: nothing is', () => {
    expect(left(reg('a'))).toEqual(['kit'])
    expect(stepsHeading(raceSteps(reg('a'), 0), false)).toBe('One step left before race day')
    const collected = reg('a', { checked_in: true })
    expect(left(collected)).toEqual([])
    expect(stepsHeading(raceSteps(collected, 0), false)).toBe('You are ready for race day')
  })

  it('a waived free entry counts as confirmed', () => {
    const [entry] = raceSteps(reg('a', { payment_status: 'waived', race_categories: { name: 'VIP', price: 0 } }), 0)
    expect(entry).toMatchObject({ title: 'Entry confirmed', detail: 'VIP, Free', done: true })
  })

  it('virtual: no bib or kit, the distance is the step', () => {
    const race = reg('v', { bib_number: null }, { event_type: 'virtual', target_distance_km: 60 })
    expect(raceSteps(race, 15).map((s) => s.key)).toEqual(['entry', 'distance'])
    expect(left(race, 15)).toEqual(['distance'])
    expect(left(race, 60)).toEqual([])
    expect(raceSteps(race, null)[1]).toMatchObject({ detail: 'Could not load your distance', done: false })
  })
})

describe('runner home page', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date(`${TODAY}T04:00:00Z`), toFake: ['Date'] })
    h.tables = { runner_profiles: { data: { id: 'rp-1', full_name: 'Wani Aziz' } } }
  })
  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })
  const show = async () => render(await RunnerDashboard())

  it('counts down to the next race and links to the kit QR', async () => {
    h.tables.registrations = { data: [reg('next')] }
    await show()
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Hi, Wani')
    const race = screen.getByRole('region', { name: 'days to Race next' })
    expect(within(race).getByText('26')).toBeInTheDocument()
    expect(within(race).getByText('KL-001')).toBeInTheDocument()
    expect(within(race).getByRole('link', { name: 'Show kit QR' })).toHaveAttribute('href', '/runner/events/evt-next/bib')
    expect(screen.queryByRole('heading', { name: 'Also coming up' })).not.toBeInTheDocument()
  })

  it('links to every other race, also when its registration has closed', async () => {
    h.tables.registrations = {
      data: [reg('closed', {}, { event_date: '2027-04-18', status: 'closed' }), reg('next'), reg('may', {}, { event_date: '2027-05-18' })],
    }
    await show()
    const others = screen.getByRole('region', { name: 'Also coming up' })
    expect(within(others).getAllByRole('link').map((a) => a.getAttribute('href'))).toEqual([
      '/runner/events/evt-closed',
      '/runner/events/evt-may',
    ])
    expect(within(others).getByText('Sun, 18 Apr 2027 · 10K')).toBeInTheDocument()
  })

  it('sends an unpaid runner to payment', async () => {
    h.tables.registrations = { data: [reg('a', { payment_status: 'pending', bib_number: null })] }
    await show()
    expect(screen.getByRole('link', { name: 'Pay now' })).toHaveAttribute('href', '/runner/events/evt-a/payment')
    expect(screen.queryByRole('link', { name: 'Show kit QR' })).not.toBeInTheDocument()
  })

  const virtual = reg('v', { bib_number: null }, { event_type: 'virtual', target_distance_km: 60 })

  it('reads this race’s runs on their own, not from the capped list of all runs', async () => {
    h.tables.registrations = { data: [virtual] }
    h.tables.run_logs = { data: [{ distance_km: 20 }] }
    h.tables['run_logs:evt-v'] = { data: [{ distance_km: 10 }, { distance_km: 5 }] }
    await show()
    expect(screen.getByRole('progressbar', { name: 'Distance logged' })).toHaveAttribute('aria-valuenow', '15')
    expect(screen.getByText('20.0')).toBeInTheDocument()
  })

  it('never shows 0 km when the race’s runs could not be loaded', async () => {
    h.tables.registrations = { data: [virtual] }
    h.tables['run_logs:evt-v'] = { data: null, error: { message: 'offline' } }
    await show()
    expect(screen.getByText(/Could not load your distance\. Open/)).toBeInTheDocument()
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
    expect(screen.queryByText(/0\.0 of 60/)).not.toBeInTheDocument()
  })

  it('says so when races could not be loaded, instead of "no race"', async () => {
    h.tables.registrations = { data: null, error: { message: 'offline' } }
    await show()
    expect(screen.getByRole('heading', { name: 'Could not load your races' })).toBeInTheDocument()
    expect(screen.queryByText('No race booked yet')).not.toBeInTheDocument()
  })
})
