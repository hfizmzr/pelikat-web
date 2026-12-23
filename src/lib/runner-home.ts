import { isUpcomingRace, malaysiaToday } from '@/lib/event-dates'
import { formatRM } from '@/lib/merch'
import { isConfirmedStatus } from '@/lib/registration-status'

export interface HomeRegistration {
  id: string
  bib_number: string | null
  payment_status: string
  checked_in: boolean | null
  events: {
    id: string
    name: string
    event_date: string
    status: string
    event_type: string | null
    target_distance_km: number | null
  } | null
  race_categories: { name: string; price: number | null } | null
}

export type UpcomingRace = HomeRegistration & { events: NonNullable<HomeRegistration['events']> }

/** The runner's races from today on, soonest first. Refunded entries are out of the race. */
export function upcomingRaces(registrations: HomeRegistration[], today: string = malaysiaToday()): UpcomingRace[] {
  return registrations
    .filter((r): r is UpcomingRace => !!r.events && r.payment_status !== 'refunded' && isUpcomingRace(r.events, today))
    .sort((a, b) => a.events.event_date.localeCompare(b.events.event_date))
}

export const isVirtualRace = (race: UpcomingRace) => race.events.event_type === 'virtual'

function formatFee(price: number | null | undefined): string | null {
  if (price == null) return null
  return Number(price) === 0 ? 'Free' : formatRM(price)
}

export interface RaceStep {
  key: 'entry' | 'bib' | 'kit' | 'distance'
  title: string
  detail: string
  done: boolean
  /** Set when the runner can do this step in the app now. */
  href?: string
}

/**
 * What the runner still has to do for a race. Virtual races have no bib or kit.
 * loggedKm is null when the runs could not be loaded.
 */
export function raceSteps(race: UpcomingRace, loggedKm: number | null): RaceStep[] {
  const { id, target_distance_km } = race.events
  const paid = isConfirmedStatus(race.payment_status)
  const isFree = race.race_categories?.price != null && Number(race.race_categories.price) === 0
  const entryDetail = [race.race_categories?.name, formatFee(race.race_categories?.price)].filter(Boolean).join(', ')

  const entry: RaceStep = paid
    ? { key: 'entry', title: isFree ? 'Entry confirmed' : 'Entry paid', detail: entryDetail, done: true }
    : {
        key: 'entry',
        title: isFree ? 'Confirm your free entry' : 'Pay for your entry',
        detail: entryDetail,
        done: false,
        href: `/runner/events/${id}/payment`,
      }

  if (isVirtualRace(race)) {
    const target = Number(target_distance_km || 0)
    if (!target) return [entry]
    const done = loggedKm !== null && loggedKm >= target
    return [
      entry,
      {
        key: 'distance',
        title: done ? 'Distance finished' : 'Finish your distance',
        detail: loggedKm === null ? 'Could not load your distance' : `${loggedKm.toFixed(1)} of ${target} km logged`,
        done,
        href: paid && !done ? `/runner/run-log?event=${id}` : undefined,
      },
    ]
  }

  return [
    entry,
    race.bib_number
      ? { key: 'bib', title: 'Bib assigned', detail: race.bib_number, done: true }
      : {
          key: 'bib',
          title: 'Get your bib number',
          detail: paid ? 'We will notify you when it is ready' : 'Comes after your entry is confirmed',
          done: false,
        },
    race.checked_in
      ? { key: 'kit', title: 'Kit collected', detail: 'You are ready to run', done: true }
      : {
          key: 'kit',
          title: 'Collect your kit',
          detail: race.bib_number ? 'Show your kit QR at the counter' : 'You need your bib number first',
          done: false,
          href: race.bib_number ? `/runner/events/${id}/bib` : undefined,
        },
  ]
}

const COUNT_WORDS = ['No', 'One', 'Two', 'Three']

export function stepsHeading(steps: RaceStep[], isVirtual: boolean): string {
  const left = steps.filter((s) => !s.done).length
  if (left === 0) return isVirtual ? 'You have done everything' : 'You are ready for race day'
  return `${COUNT_WORDS[left] ?? left} ${left === 1 ? 'step' : 'steps'} left${isVirtual ? '' : ' before race day'}`
}
