import { createClient } from '@/lib/supabase/server'
import { PageHeader } from '@/components/app/page-header'
import { ExploreEvents, type ExploreEvent } from '@/components/runner/explore-events'
import { malaysiaToday } from '@/lib/event-dates'
import type { Metadata } from 'next'

export const metadata: Metadata = {
  title: 'Explore events - Pelikat',
  description: 'Discover and register for upcoming running events',
}

type Supabase = Awaited<ReturnType<typeof createClient>>

async function loadEvents(supabase: Supabase, search: string) {
  let query = supabase
    .from('events')
    .select('id, name, status, event_type, event_date, location, race_categories(count)')
    .in('status', ['published', 'closed'])
    // Newest first, so a very long list loses its oldest races, not the next ones.
    .order('event_date', { ascending: false })

  if (search) {
    query = query.or(
      `name.ilike.%${search}%,description.ilike.%${search}%,location.ilike.%${search}%`
    )
  }

  const { data } = await query
  return (data ?? []).reverse()
}

async function loadMyEntries(supabase: Supabase) {
  const { data: { user } } = await supabase.auth.getUser()

  const { data: profile } = await supabase
    .from('runner_profiles')
    .select('id')
    .eq('user_id', user?.id)
    .single()

  const { data } = await supabase
    .from('registrations')
    .select('event_id, payment_status, bib_number, race_categories(name)')
    .eq('runner_id', profile?.id)
    .order('created_at', { ascending: true })

  // One entry per event; the newest wins.
  return new Map((data ?? []).map((entry) => [entry.event_id as string, entry]))
}

export default async function RunnerEventsPage({
  searchParams,
}: {
  searchParams: Promise<{ period?: string; search?: string }>
}) {
  const [{ search = '' }, supabase] = await Promise.all([searchParams, createClient()])
  const [rows, entries] = await Promise.all([loadEvents(supabase, search), loadMyEntries(supabase)])

  const events: ExploreEvent[] = rows
    // A closed race takes no more runners: only those who entered still see it.
    .filter((event) => event.status === 'published' || entries.has(event.id))
    .map((event) => {
      const entry = entries.get(event.id)
      const category = entry?.race_categories as unknown as { name: string } | null | undefined
      return {
        id: event.id,
        name: event.name,
        event_date: event.event_date,
        event_type: event.event_type,
        location: event.location,
        categoryCount: event.race_categories?.[0]?.count ?? 0,
        entry: entry
          ? { paymentStatus: entry.payment_status, bibNumber: entry.bib_number, categoryName: category?.name ?? null }
          : null,
      }
    })

  return (
    <div className="flex w-full flex-col pb-6">
      <PageHeader title="Explore events" className="px-5 pt-5" />
      <ExploreEvents events={events} today={malaysiaToday()} search={search} />
    </div>
  )
}
