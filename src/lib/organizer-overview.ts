import type { SupabaseClient } from '@supabase/supabase-js'
import { RACE_CONSOLE_STATUSES, daysUntil, formatDay, lastDays, malaysiaToday } from '@/lib/event-dates'
import { getSafeRunnerProfiles } from '@/lib/runner-profiles-safe'

// Reads for the organizer Overview. Totals use count queries: PostgREST returns
// at most 1,000 rows per read, so counting fetched rows is wrong for a big race.

const CHART_DAYS = 14
const RECENT_LIMIT = 5
const PAGE_SIZE = 1000

export type OverviewCategory = { id: string; name: string; filled: number; maxSlots: number | null }

export type OverviewRace = {
  id: string
  name: string
  eventDate: string
  location: string | null
  isVirtual: boolean
  daysToGo: number
  /** null when the counts could not be read. */
  categories: OverviewCategory[] | null
}

export type AttentionItem = {
  kind: 'payment' | 'bib' | 'results'
  title: string
  description: string
  href: string
}

export type OverviewRegistration = {
  id: string
  runnerName: string | null
  eventName: string | null
  categoryName: string | null
  bib: string | null
  isVirtual: boolean
  registeredOn: string
  paymentStatus: string
}

function logged<T extends { error: { message: string } | null }>(what: string, result: T): T {
  if (result.error) console.error(`organizer overview: ${what}`, { message: result.error.message })
  return result
}

/** The next race by the same rule as the race console: published or closed, today or later. */
export async function getNextRace(
  supabase: SupabaseClient,
  organizerId: string,
  today: string = malaysiaToday(),
): Promise<{ race: OverviewRace | null; failed: boolean }> {
  const { data, error } = logged(
    'next race',
    await supabase
      .from('events')
      .select('id, name, event_date, location, event_type, race_categories(id, name, max_slots)')
      .eq('organizer_id', organizerId)
      .in('status', [...RACE_CONSOLE_STATUSES])
      .gte('event_date', today)
      .order('event_date', { ascending: true })
      .order('id', { ascending: true })
      .limit(1)
      .maybeSingle(),
  )
  if (!data) return { race: null, failed: !!error }

  const categories = (data.race_categories ?? []) as { id: string; name: string; max_slots: number | null }[]
  // Every registration holds its place, paid or not (same rule as the database).
  const counts = await Promise.all(
    categories.map(async (category) =>
      logged(
        'places filled',
        await supabase
          .from('registrations')
          .select('id', { count: 'exact', head: true })
          .eq('event_id', data.id)
          .eq('category_id', category.id),
      ),
    ),
  )

  return {
    failed: false,
    race: {
      id: data.id,
      name: data.name,
      eventDate: data.event_date,
      location: data.location,
      isVirtual: data.event_type === 'virtual',
      daysToGo: daysUntil(data.event_date, today),
      categories: counts.some((c) => c.error)
        ? null
        : categories.map((c, i) => ({ id: c.id, name: c.name, filled: counts[i].count ?? 0, maxSlots: c.max_slots })),
    },
  }
}

const plural = (n: number, one: string, many: string) => `${n.toLocaleString('en-MY')} ${n === 1 ? one : many}`

/**
 * What is waiting on the organizer; a line with nothing to do is left out.
 * null when a read failed, so the page never claims "all clear" by mistake.
 */
export async function getAttentionItems(
  supabase: SupabaseClient,
  organizerId: string,
  today: string = malaysiaToday(),
): Promise<AttentionItem[] | null> {
  const [pending, noBib, unpublished] = await Promise.all([
    supabase
      .from('registrations')
      .select('created_at, events!inner(event_date)', { count: 'exact' })
      .eq('organizer_id', organizerId)
      .eq('payment_status', 'pending')
      .gte('events.event_date', today)
      .order('created_at', { ascending: true })
      .limit(1),
    // Virtual events never get bibs (migration 067).
    supabase
      .from('registrations')
      .select('id, events!inner(event_date, event_type)', { count: 'exact', head: true })
      .eq('organizer_id', organizerId)
      .in('payment_status', ['paid', 'waived'])
      .is('bib_number', null)
      .eq('events.event_type', 'physical')
      .gte('events.event_date', today),
    supabase
      .from('events')
      .select('id, name, event_date', { count: 'exact' })
      .eq('organizer_id', organizerId)
      .in('status', [...RACE_CONSOLE_STATUSES])
      .lt('event_date', today)
      .not('results_published', 'is', true)
      .order('event_date', { ascending: false })
      .limit(1),
  ])
  logged('awaiting payment', pending)
  logged('runners without a bib', noBib)
  logged('unpublished results', unpublished)
  if (pending.error || noBib.error || unpublished.error) return null

  const items: AttentionItem[] = []

  const pendingCount = pending.count ?? 0
  const oldest = pending.data?.[0]?.created_at as string | undefined
  if (pendingCount > 0) {
    const age = oldest ? -daysUntil(malaysiaToday(new Date(oldest)), today) : 0
    items.push({
      kind: 'payment',
      title: `${plural(pendingCount, 'entry', 'entries')} awaiting payment`,
      description:
        age <= 0 ? 'Registered today' : `${pendingCount === 1 ? 'Registered' : 'Oldest registered'} ${plural(age, 'day', 'days')} ago`,
      href: '/organizer/runners?filter=pending',
    })
  }

  const noBibCount = noBib.count ?? 0
  if (noBibCount > 0) {
    items.push({
      kind: 'bib',
      title: `${plural(noBibCount, 'paid runner has', 'paid runners have')} no bib`,
      // Bibs are assigned on payment; only an admin can add a missing one.
      description: 'Ask Pelikat to assign it before kit collection',
      href: '/organizer/runners?filter=no-bib',
    })
  }

  const unpublishedCount = unpublished.count ?? 0
  const latest = unpublished.data?.[0] as { id: string; name: string; event_date: string } | undefined
  if (unpublishedCount > 0 && latest) {
    items.push(
      unpublishedCount === 1
        ? {
            kind: 'results',
            title: `Publish ${latest.name} results`,
            description: `Finished on ${formatDay(latest.event_date)}`,
            href: `/organizer/events/${latest.id}`,
          }
        : {
            kind: 'results',
            title: `Publish results for ${unpublishedCount} finished events`,
            description: `Latest: ${latest.name}, ${formatDay(latest.event_date)}`,
            href: '/organizer/events',
          },
    )
  }

  return items
}

/** Registrations on each of the last 14 Malaysian days, quiet days included. null when the read failed. */
export async function getRegistrationsPerDay(
  supabase: SupabaseClient,
  organizerId: string,
  today: string = malaysiaToday(),
): Promise<{ date: string; count: number }[] | null> {
  const counts = new Map(lastDays(CHART_DAYS, today).map((date) => [date, 0]))
  const [firstDay] = counts.keys()
  const since = new Date(`${firstDay}T00:00:00+08:00`).toISOString()

  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = logged(
      'registrations per day',
      await supabase
        .from('registrations')
        .select('created_at')
        .eq('organizer_id', organizerId)
        .gte('created_at', since)
        .order('created_at', { ascending: true })
        .order('id', { ascending: true })
        .range(from, from + PAGE_SIZE - 1),
    )
    if (error) return null
    for (const row of data ?? []) {
      const day = malaysiaToday(new Date(row.created_at))
      const count = counts.get(day)
      if (count !== undefined) counts.set(day, count + 1)
    }
    if (!data || data.length < PAGE_SIZE) break
  }
  return [...counts].map(([date, count]) => ({ date, count }))
}

/** The latest registrations. null when the read failed. */
export async function getRecentRegistrations(
  supabase: SupabaseClient,
  organizerId: string,
): Promise<OverviewRegistration[] | null> {
  const { data, error } = logged(
    'recent registrations',
    await supabase
      .from('registrations')
      .select(
        'id, payment_status, created_at, runner_id, guest_name, bib_number, events(name, event_type), race_categories(name)',
      )
      .eq('organizer_id', organizerId)
      .order('created_at', { ascending: false })
      .limit(RECENT_LIMIT),
  )
  if (error) return null

  // Many-to-one embeds come back as an object (or null), not an array.
  const rows = (data ?? []) as unknown as {
    id: string
    payment_status: string
    created_at: string
    runner_id: string | null
    guest_name: string | null
    bib_number: string | null
    events: { name: string | null; event_type: string | null } | null
    race_categories: { name: string | null } | null
  }[]
  const profiles = await getSafeRunnerProfiles(supabase, rows.map((r) => r.runner_id))

  return rows.map((r) => ({
    id: r.id,
    // Invited guests without an account have no profile, only guest_name.
    runnerName: profiles.get(r.runner_id ?? '')?.full_name || r.guest_name || null,
    eventName: r.events?.name ?? null,
    categoryName: r.race_categories?.name ?? null,
    bib: r.bib_number,
    isVirtual: r.events?.event_type === 'virtual',
    registeredOn: formatDay(malaysiaToday(new Date(r.created_at))),
    paymentStatus: r.payment_status,
  }))
}
