import { ChevronRight, Search, X } from "lucide-react"
import { createClient } from '@/lib/supabase/server'
import Link from 'next/link'
import { StatusTag } from '@/components/ui/status-tag'
import { PageHeader } from '@/components/app/page-header'
import { Card } from '@/components/ui/card'
import { formatDay, malaysiaToday } from '@/lib/event-dates'
import type { Metadata } from 'next'

export const metadata: Metadata = {
  title: 'Explore events - Pelikat',
  description: 'Discover and register for upcoming running events',
}

export default async function RunnerEventsPage({
  searchParams,
}: {
  searchParams: Promise<{ period?: string; search?: string }>
}) {
  const { period = 'upcoming', search = '' } = await searchParams
  const supabase = await createClient()
  const today = malaysiaToday()

  const { data: { user } } = await supabase.auth.getUser()

  const { data: profile } = await supabase
    .from('runner_profiles')
    .select('id')
    .eq('user_id', user?.id)
    .single()

  const { data: myRegistrations } = await supabase
    .from('registrations')
    .select('*, events(name, event_date, location, status), race_categories(name)')
    .eq('runner_id', profile?.id)
    .order('created_at', { ascending: false })

  const registeredEventIds = myRegistrations?.map(r => r.event_id) || []

  let eventsQuery = supabase
    .from('events')
    .select('*, organizers(name), race_categories(count)')
    .eq('status', 'published')
    .order('event_date', { ascending: true })

  if (period === 'upcoming') {
    eventsQuery = eventsQuery.gte('event_date', today)
  } else if (period === 'past') {
    eventsQuery = eventsQuery.lt('event_date', today)
  }

  if (search) {
    eventsQuery = eventsQuery.or(
      `name.ilike.%${search}%,description.ilike.%${search}%,location.ilike.%${search}%`
    )
  }

  const { data: events } = await eventsQuery

  const tabs = [
    { label: 'Upcoming', value: 'upcoming' },
    { label: 'Past', value: 'past' },
    { label: 'All', value: 'all' },
  ]

  const unjoinedEvents = events?.filter(e => !registeredEventIds.includes(e.id)) || []
  const joinedEvents = events?.filter(e => registeredEventIds.includes(e.id)) || []

  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

  const periodHref = (value: string) => `/runner/events?${new URLSearchParams({ period: value, ...(search && { search }) })}`

  return (
    <div className="flex w-full flex-col pb-6">
      <PageHeader title="Explore events" className="px-5 pt-5" />

      {/* Only the search stays on screen while scrolling. */}
      <div className="sticky top-0 z-40 bg-background/95 px-5 py-3 backdrop-blur-md">
        <form action="/runner/events" method="GET" className="relative">
          <input type="hidden" name="period" value={period} />
          <Search aria-hidden="true" className="absolute top-1/2 left-4 size-5 -translate-y-1/2 text-muted-foreground" />
          <input
            type="search"
            name="search"
            defaultValue={search}
            placeholder="Search events and places"
            aria-label="Search events and locations"
            className="h-12 w-full rounded-full bg-card pr-12 pl-12 text-base text-foreground outline-none placeholder:text-muted-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 forced-colors:border [&::-webkit-search-cancel-button]:hidden"
          />
          {search && (
            <Link
              href={`/runner/events?period=${period}`}
              aria-label="Clear search"
              className="absolute top-1/2 right-1 flex size-10 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
            >
              <X aria-hidden="true" className="size-5" />
            </Link>
          )}
        </form>
      </div>

      {/* Looks like SegmentedControl, but these are links: each one is its own page. */}
      <nav aria-label="When" className="mx-5 flex gap-1 rounded-full bg-card p-1">
        {tabs.map(tab => (
          <Link
            key={tab.value}
            aria-current={period === tab.value ? 'page' : undefined}
            href={periodHref(tab.value)}
            className="flex min-h-11 flex-1 items-center justify-center rounded-full text-sm font-medium text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 aria-[current=page]:bg-secondary aria-[current=page]:text-secondary-foreground forced-colors:aria-[current=page]:outline-2"
          >
            {tab.label}
          </Link>
        ))}
      </nav>

      <div className="flex flex-col gap-6 px-5 pt-6">
        {joinedEvents.length > 0 && !search && (
          <section aria-labelledby="registered-events" className="flex flex-col gap-2.5">
            <h2 id="registered-events" className="text-lg leading-snug font-semibold">Your registered events</h2>
            <div className="-mx-5 flex snap-x scroll-px-5 gap-2.5 overflow-x-auto px-5 scrollbar-none">
              {joinedEvents.map(event => {
                const reg = myRegistrations?.find(r => r.event_id === event.id)
                return (
                  <Link
                    key={event.id}
                    href={`/runner/events/${event.id}`}
                    className="flex w-[260px] shrink-0 snap-start flex-col rounded-3xl bg-card p-5 outline-none transition-transform focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset active:scale-[0.98]"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm text-muted-foreground">
                        {formatDay(event.event_date, { weekday: 'short', day: 'numeric', month: 'short' })}
                      </span>
                      <StatusTag status={reg?.payment_status} />
                    </div>
                    <h3 className="mt-2 mb-3 line-clamp-2 text-[17px] leading-snug font-semibold">
                      {event.name}
                    </h3>
                    <p className="mt-auto truncate text-sm text-muted-foreground">
                      {reg?.race_categories?.name}
                      {event.event_type !== 'virtual' && reg?.bib_number && (
                        <> · <span className="font-mono font-medium text-foreground">{reg.bib_number}</span></>
                      )}
                    </p>
                  </Link>
                )
              })}
            </div>
          </section>
        )}

        <section aria-labelledby="event-list" className="flex flex-col gap-2.5">
          <h2 id="event-list" className="text-lg leading-snug font-semibold">
            {search ? 'Search results' : 'Discover events'}
          </h2>

          {unjoinedEvents.length > 0 ? (
            <Card className="py-2">
              <ul className="px-2">
                {unjoinedEvents.map(event => (
                  <li key={event.id}>
                    <Link
                      href={`/runner/events/${event.id}`}
                      className="flex items-center gap-3.5 rounded-2xl p-2.5 outline-none transition-colors hover:bg-muted focus-visible:ring-[3px] focus-visible:ring-ring/50"
                    >
                      <span className="flex min-h-[52px] w-[52px] shrink-0 flex-col items-center justify-center rounded-[14px] bg-secondary text-secondary-foreground">
                        <span className="text-xs leading-4">{formatDay(event.event_date, { month: 'short' })}</span>
                        <span className="text-xl leading-6 font-semibold tabular-nums">{formatDay(event.event_date, { day: 'numeric' })}</span>
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="line-clamp-2 leading-snug font-semibold wrap-break-word">{event.name}</span>
                        <span className="mt-0.5 block text-sm wrap-break-word text-muted-foreground">
                          {[
                            event.event_type === 'virtual' ? 'Virtual' : event.location,
                            plural(event.race_categories?.[0]?.count || 0, 'category', 'categories'),
                          ].filter(Boolean).join(' · ')}
                        </span>
                      </span>
                      <ChevronRight aria-hidden="true" className="size-[18px] shrink-0 text-muted-foreground" />
                    </Link>
                  </li>
                ))}
              </ul>
            </Card>
          ) : (
            <Card className="gap-1 px-6 py-10 text-center">
              <p className="font-semibold">{search ? 'No events found' : 'No events available'}</p>
              <p className="text-sm text-muted-foreground">
                {search ? 'Try a different search or time period' : 'New races appear here when organizers publish them'}
              </p>
            </Card>
          )}
        </section>
      </div>
    </div>
  )
}
