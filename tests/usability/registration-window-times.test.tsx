// Covers: registration open/close times are entered and shown in Malaysia time

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'

const h = vi.hoisted(() => ({ insert: vi.fn(), updateEventDates: vi.fn() }))

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
}))
vi.mock('@/lib/audit', () => ({ logAudit: vi.fn(() => Promise.resolve()) }))
vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({
    auth: {
      getUser: () => Promise.resolve({ data: { user: { id: 'u-1', app_metadata: { organizer_id: 'org-1' } } } }),
    },
    from: (table: string) =>
      table === 'events'
        ? {
            insert: (row: unknown) => {
              h.insert(row)
              return { select: () => ({ single: () => Promise.resolve({ data: { id: 'ev-1' }, error: null }) }) }
            },
          }
        : { upsert: () => Promise.resolve({ error: null }) },
  }),
}))
vi.mock('@/components/events/actions', () => ({
  deleteEvent: vi.fn(),
  updateEventStatus: vi.fn(),
  setResultsPublished: vi.fn(),
  updateEventDates: h.updateEventDates,
}))

import { NewEventForm } from '@/components/events/new-event-form'
import { EventSettingsPanel } from '@/components/events/event-settings-panel'

beforeEach(() => vi.clearAllMocks())

const type = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } })

describe('Registration window times', () => {
  it('saves a new event at the Malaysia time that was entered', async () => {
    const { container } = render(<NewEventForm />)
    type(/Event name/i, 'Test Run')
    fireEvent.change(container.querySelector('input[type="date"]')!, { target: { value: '2027-03-01' } })
    type('Registration opens', '2027-01-05T09:00')
    fireEvent.submit(container.querySelector('form')!)

    await waitFor(() => expect(h.insert).toHaveBeenCalledTimes(1))
    expect(h.insert.mock.calls[0][0]).toMatchObject({ reg_open: '2027-01-05T01:00:00.000Z', reg_close: null })
  })

  it('shows saved times in Settings and saves them back unchanged', async () => {
    h.updateEventDates.mockResolvedValue(undefined)
    render(
      <EventSettingsPanel
        eventId="ev-1"
        eventName="Test Run"
        currentStatus="draft"
        regOpen="2027-01-05T01:00:00+00:00"
        regClose="2027-01-31T15:59:00+00:00"
        resultsPublished={false}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }))
    expect(await screen.findByLabelText('Opens')).toHaveValue('2027-01-05T09:00')
    expect(screen.getByLabelText('Closes')).toHaveValue('2027-01-31T23:59')

    fireEvent.click(screen.getByRole('button', { name: 'Save Dates' }))
    await waitFor(() =>
      expect(h.updateEventDates).toHaveBeenCalledWith('ev-1', {
        reg_open: '2027-01-05T01:00:00.000Z',
        reg_close: '2027-01-31T15:59:00.000Z',
      })
    )
  })

  it('clearing a date removes the limit', async () => {
    h.updateEventDates.mockResolvedValue(undefined)
    render(
      <EventSettingsPanel
        eventId="ev-1"
        eventName="Test Run"
        currentStatus="draft"
        regOpen="2027-01-05T01:00:00+00:00"
        regClose={null}
        resultsPublished={false}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }))
    fireEvent.change(await screen.findByLabelText('Opens'), { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save Dates' }))
    await waitFor(() => expect(h.updateEventDates).toHaveBeenCalledWith('ev-1', { reg_open: null, reg_close: null }))
  })

  it('refuses a mistyped year instead of removing the limit', async () => {
    render(
      <EventSettingsPanel
        eventId="ev-1"
        eventName="Test Run"
        currentStatus="draft"
        regOpen={null}
        regClose={null}
        resultsPublished={false}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }))
    fireEvent.change(await screen.findByLabelText('Closes'), { target: { value: '20271-01-05T09:00' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save Dates' }))
    expect(await screen.findByText(/4-digit year|4 digits/)).toBeInTheDocument()
    expect(h.updateEventDates).not.toHaveBeenCalled()
  })

  it('refuses a half-filled date instead of removing the limit', async () => {
    render(
      <EventSettingsPanel
        eventId="ev-1"
        eventName="Test Run"
        currentStatus="draft"
        regOpen={null}
        regClose="2027-01-05T00:00:00.000Z"
        resultsPublished={false}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }))
    const closes = await screen.findByLabelText('Closes')
    fireEvent.change(closes, { target: { value: '' } })
    Object.defineProperty(closes, 'validity', { value: { badInput: true } })
    fireEvent.click(screen.getByRole('button', { name: 'Save Dates' }))
    expect(await screen.findByText(/full date and time/)).toBeInTheDocument()
    expect(h.updateEventDates).not.toHaveBeenCalled()
  })

  it('refuses a mistyped year on a new event', async () => {
    const { container } = render(<NewEventForm />)
    type(/Event name/i, 'Test Run')
    fireEvent.change(container.querySelector('input[type="date"]')!, { target: { value: '2027-03-01' } })
    type('Registration closes', '20271-01-05T09:00')
    fireEvent.submit(container.querySelector('form')!)
    expect(await screen.findByText(/4-digit year|4 digits/)).toBeInTheDocument()
    expect(h.insert).not.toHaveBeenCalled()
  })
})
