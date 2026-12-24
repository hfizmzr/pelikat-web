// Covers: UC11 explore events — time filter and which races are listed

import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ExploreEvents, type ExploreEvent } from '@/components/runner/explore-events'

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(window.location.search),
}))

const race = (id: string, event_date: string, entry: ExploreEvent['entry'] = null): ExploreEvent => ({
  id, name: `Race ${id}`, event_date, event_type: 'physical', location: 'Kuala Lumpur', categoryCount: 1, entry,
})
const refunded = { paymentStatus: 'refunded', bibNumber: 'N10-001', categoryName: '10K' }
const events = [race('old', '2026-11-04', refunded), race('today', '2026-12-23'), race('next', '2027-01-10')]
const show = (search = '') => render(<ExploreEvents events={events} today="2026-12-23" search={search} />)
const names = () => screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)

beforeEach(() => window.history.replaceState(null, '', '/runner/events'))
afterEach(cleanup)

describe('ExploreEvents', () => {
  it('starts on upcoming races, today included', () => {
    show()
    expect(screen.getByText('Race today')).toBeInTheDocument()
    expect(screen.getByText('Race next')).toBeInTheDocument()
    expect(screen.queryByText('Race old')).toBeNull()
  })

  it('switches the filter in the address without loading the page again', () => {
    const push = vi.spyOn(window.history, 'pushState')
    const { rerender } = show()
    const past = within(screen.getByRole('navigation', { name: 'When' })).getByRole('link', { name: 'Past' })
    expect(fireEvent.click(past)).toBe(false) // the browser's own page load is stopped
    expect(push).toHaveBeenCalledWith(null, '', '/runner/events?period=past')
    rerender(<ExploreEvents events={events} today="2026-12-23" search="" />)
    expect(names()).toEqual(['Race old'])
    expect(screen.getByText('Refunded')).toBeInTheDocument()
    expect(screen.queryByText('Race today')).toBeNull()
    push.mockRestore()
  })

  it('keeps the filter when searching', () => {
    window.history.replaceState(null, '', '/runner/events?period=all')
    const { container } = show()
    expect(container.querySelector('input[name="period"]')).toHaveValue('all')
  })

  it('also finds races the runner already joined, with their status', () => {
    window.history.replaceState(null, '', '/runner/events?period=all&search=Race')
    show('Race')
    const results = within(screen.getByRole('region', { name: 'Search results' }))
    expect(results.getAllByRole('link').map((a) => a.getAttribute('href'))).toEqual([
      '/runner/events/old', '/runner/events/today', '/runner/events/next',
    ])
    expect(within(results.getByRole('link', { name: /Race old/ })).getByText('Refunded')).toBeInTheDocument()
    expect(results.getAllByText('Refunded')).toHaveLength(1)
  })

  it('lists joined races only once when not searching', () => {
    window.history.replaceState(null, '', '/runner/events?period=all')
    show()
    expect(screen.getAllByText('Race old')).toHaveLength(1)
  })
})
