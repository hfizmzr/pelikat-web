// Covers: race console / mobile home event selection (Malaysian calendar date)

import { describe, it, expect } from 'vitest'
import { formatMoment, isRaceDay, isUpcomingRace, malaysiaDate, malaysiaToday } from '@/lib/event-dates'

describe('malaysiaToday', () => {
  it('uses the Malaysian date, not UTC', () => {
    // 2027-01-02 17:30 UTC is 2027-01-03 01:30 in Malaysia (UTC+8).
    expect(malaysiaToday(new Date('2027-01-02T17:30:00Z'))).toBe('2027-01-03')
    // 2027-01-03 15:59 UTC is still 23:59 on the 3rd in Malaysia.
    expect(malaysiaToday(new Date('2027-01-03T15:59:00Z'))).toBe('2027-01-03')
    expect(malaysiaToday(new Date('2027-01-03T16:00:00Z'))).toBe('2027-01-04')
  })
})

describe('saved moments', () => {
  // 21:15 UTC on the 28th is 05:15 on the 29th in Malaysia.
  const earlyMorning = '2026-12-28T21:15:00.123456+00:00'

  it('malaysiaDate gives the Malaysian day, not the UTC one', () => {
    expect(malaysiaDate(earlyMorning)).toBe('2026-12-29')
    expect(malaysiaDate('2026-12-31T16:00:00Z')).toBe('2027-01-01')
  })

  it('formatMoment shows Malaysian time in any zone', () => {
    expect(formatMoment(earlyMorning)).toMatch(/^29 Dec 2026, 5:15\sam$/)
    expect(formatMoment(earlyMorning, { day: 'numeric', month: 'short' })).toBe('29 Dec')
  })
})

describe('isUpcomingRace', () => {
  const today = '2026-11-19'

  it('keeps a race on its own day all day (the old UTC check dropped it at 08:00)', () => {
    const raceMorning10am = new Date('2026-11-19T02:00:00Z') // 10:00 in Malaysia
    expect(isUpcomingRace({ status: 'published', event_date: '2026-11-19' }, malaysiaToday(raceMorning10am))).toBe(true)
  })

  it('excludes past events', () => {
    expect(isUpcomingRace({ status: 'published', event_date: '2026-10-21' }, today)).toBe(false)
  })

  it('includes closed events: closed only means registration closed', () => {
    expect(isUpcomingRace({ status: 'closed', event_date: '2026-12-01' }, today)).toBe(true)
  })

  it('never includes drafts', () => {
    expect(isUpcomingRace({ status: 'draft', event_date: '2026-12-01' }, today)).toBe(false)
  })
})

describe('isRaceDay', () => {
  it('is true only on the event date', () => {
    expect(isRaceDay('2026-11-19', '2026-11-19')).toBe(true)
    expect(isRaceDay('2026-11-20', '2026-11-19')).toBe(false)
  })
})
