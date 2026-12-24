'use client'

import type { MouseEvent } from 'react'
import { ChevronRight, Search, X } from 'lucide-react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { StatusTag } from '@/components/ui/status-tag'
import { Card } from '@/components/ui/card'
import { formatDay } from '@/lib/event-dates'

export type ExploreEvent = {
  id: string
  name: string
  event_date: string
  event_type: string | null
  location: string | null
  categoryCount: number
  /** Set when this runner entered the event. */
  entry: { paymentStatus: string | null; bibNumber: string | null; categoryName: string | null } | null
}

const TABS = [
  { label: 'Upcoming', value: 'upcoming' },
  { label: 'Past', value: 'past' },
  { label: 'All', value: 'all' },
]

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/**
 * Search, time filter and list of the Explore page. The page sends every
 * event at once, so switching the filter is instant: it only changes the URL.
 */
export function ExploreEvents({ events, today, search }: { events: ExploreEvent[]; today: string; search: string }) {
  const period = useSearchParams().get('period') ?? 'upcoming'

  const shown = events.filter((event) =>
    period === 'upcoming' ? event.event_date >= today : period === 'past' ? event.event_date < today : true
  )
  const joinedEvents = shown.filter((event) => event.entry)
  // A search lists every match; without one, joined races have their own row above.
  const listed = search ? shown : shown.filter((event) => !event.entry)

  const periodHref = (value: string) => `/runner/events?${new URLSearchParams({ period: value, ...(search && { search }) })}`

  const switchPeriod = (event: MouseEvent<HTMLAnchorElement>, value: string) => {
    // Leave "open in a new tab" clicks to the browser.
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    if (value !== period) window.history.pushState(null, '', periodHref(value))
  }

  return (
    <>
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

      {/* Looks like SegmentedControl, but these are links: each one has its own address. */}
      <nav aria-label="When" className="mx-5 flex gap-1 rounded-full bg-card p-1">
        {TABS.map(tab => (
          <Link
            key={tab.value}
            aria-current={period === tab.value ? 'page' : undefined}
            href={periodHref(tab.value)}
            prefetch={false}
            onClick={(event) => switchPeriod(event, tab.value)}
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
              {joinedEvents.map(event => (
                <Link
                  key={event.id}
                  href={`/runner/events/${event.id}`}
                  className="flex w-[260px] shrink-0 snap-start flex-col rounded-3xl bg-card p-5 outline-none transition-transform focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset active:scale-[0.98]"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm text-muted-foreground">
                      {formatDay(event.event_date, { weekday: 'short', day: 'numeric', month: 'short' })}
                    </span>
                    <StatusTag status={event.entry?.paymentStatus} />
                  </div>
                  <h3 className="mt-2 mb-3 line-clamp-2 text-[17px] leading-snug font-semibold">
                    {event.name}
                  </h3>
                  <p className="mt-auto truncate text-sm text-muted-foreground">
                    {event.entry?.categoryName}
                    {event.event_type !== 'virtual' && event.entry?.bibNumber && (
                      <> · <span className="font-mono font-medium text-foreground">{event.entry.bibNumber}</span></>
                    )}
                  </p>
                </Link>
              ))}
            </div>
          </section>
        )}

        <section aria-labelledby="event-list" className="flex flex-col gap-2.5">
          <h2 id="event-list" className="text-lg leading-snug font-semibold">
            {search ? 'Search results' : 'Discover events'}
          </h2>

          {listed.length > 0 ? (
            <Card className="py-2">
              <ul className="px-2">
                {listed.map(event => (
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
                            plural(event.categoryCount, 'category', 'categories'),
                          ].filter(Boolean).join(' · ')}
                        </span>
                        {event.entry && <StatusTag status={event.entry.paymentStatus} className="mt-1.5" />}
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
    </>
  )
}
