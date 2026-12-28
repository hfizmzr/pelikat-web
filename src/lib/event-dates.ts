// Calendar-date helpers for events. events.event_date is a Postgres `date`
// (no time, no zone) and every Pelikat race runs in Malaysia, so "today" has
// to be the Malaysian calendar date, not the server's UTC date and not
// `new Date(event_date)` (UTC midnight = 08:00 in Malaysia, which drops a
// race off the console halfway through race morning).

const MALAYSIA_TZ = 'Asia/Kuala_Lumpur'

// Built once: making a formatter is slow, and long payment lists format every row.
// en-CA formats as YYYY-MM-DD.
const MALAYSIA_DATE = new Intl.DateTimeFormat('en-CA', {
  timeZone: MALAYSIA_TZ,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})

/**
 * The Malaysian calendar date (YYYY-MM-DD) of a saved moment. Timestamps are
 * stored in UTC, so `created_at.slice(0, 10)` is yesterday until 08:00 here.
 */
export function malaysiaDate(iso: string): string {
  return malaysiaToday(new Date(iso))
}

/** A saved moment as Malaysian date and time, whatever zone the server runs in. */
export function formatMoment(
  iso: string,
  options: Intl.DateTimeFormatOptions = { dateStyle: 'medium', timeStyle: 'short' },
): string {
  return new Date(iso).toLocaleString('en-MY', { ...options, timeZone: MALAYSIA_TZ })
}

/** Today's date in Malaysia as YYYY-MM-DD, comparable to events.event_date. */
export function malaysiaToday(now: Date = new Date()): string {
  return MALAYSIA_DATE.format(now)
}

/**
 * Statuses an event can have and still be run from the race console:
 * `closed` only means registration has closed, the race itself may be ahead.
 * Drafts are never shown.
 */
export const RACE_CONSOLE_STATUSES = ['published', 'closed'] as const

/** True for an event the organizer may still run: not a draft, dated today or later. */
export function isUpcomingRace(
  event: { status: string; event_date: string },
  today: string = malaysiaToday(),
): boolean {
  return (
    (RACE_CONSOLE_STATUSES as readonly string[]).includes(event.status) &&
    event.event_date >= today
  )
}

/** True when the event takes place today (Malaysian date). */
export function isRaceDay(eventDate: string, today: string = malaysiaToday()): boolean {
  return eventDate === today
}

const DAY_MS = 24 * 60 * 60 * 1000

/** Whole days from today (Malaysia) to an event date; negative once it has passed. */
export function daysUntil(eventDate: string, today: string = malaysiaToday()): number {
  return Math.round((Date.parse(eventDate.slice(0, 10)) - Date.parse(today)) / DAY_MS)
}

/** The last `count` calendar dates up to and including today, oldest first. */
export function lastDays(count: number, today: string = malaysiaToday()): string[] {
  const end = Date.parse(today)
  return Array.from({ length: count }, (_, i) => new Date(end - (count - 1 - i) * DAY_MS).toISOString().slice(0, 10))
}

/** "20 Dec" from a YYYY-MM-DD date, whatever zone the server runs in. */
export function formatDay(date: string, options: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short' }): string {
  return new Date(date.slice(0, 10)).toLocaleDateString('en-GB', { ...options, timeZone: 'UTC' })
}
