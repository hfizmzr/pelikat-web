import { ArrowRight, Calendar, CalendarPlus, Flag, MapPin, Plus, QrCode } from "lucide-react"
import { EmptyState } from '@/components/app/empty-state'
import { PageHeader } from '@/components/app/page-header'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Progress } from '@/components/ui/progress'
import { StatusTag } from '@/components/ui/status-tag'
import { EventTypeTag } from '@/components/events/event-type-tag'
import { cn } from '@/lib/utils'
import { createClient } from '@/lib/supabase/server'
import { isConfirmedStatus } from '@/lib/registration-status'
import Link from 'next/link'
import type { Metadata } from 'next'

export const metadata: Metadata = {
  title: 'Events - Pelikat',
  description: 'Your running events and their categories',
}

const PAGE = 'mx-auto flex w-full max-w-[1440px] flex-col gap-5 px-4 pt-2 pb-8 sm:px-6'

// One row on a wide card, stacked on a narrow one. Follows the card, not the screen, because the side menu takes space too.
const COLUMNS =
  '@4xl:grid-cols-[minmax(0,2.2fr)_112px_repeat(3,76px)_minmax(0,1.2fr)_232px] @4xl:items-center @4xl:gap-5'

function EventListHeader() {
  return (
    <div aria-hidden="true" className={cn('hidden px-6 pt-2 pb-1 text-[13px] text-muted-foreground @4xl:grid', COLUMNS)}>
      <span>Event</span>
      <span>Status</span>
      <span className="text-right">Registered</span>
      <span className="text-right">Confirmed</span>
      <span className="text-right">Checked in</span>
      <span>Capacity</span>
      <span />
    </div>
  )
}

export default async function OrganizerEventsPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  const organizerId = user?.app_metadata?.organizer_id as string | undefined

  if (!organizerId) {
    return (
      <div className={PAGE}>
        <PageHeader title="Events" />
        <EmptyState icon={Flag} title="No organizer profile">
          No organizer account is linked to this user.
        </EmptyState>
      </div>
    )
  }

  const { data: events, error } = await supabase
    .from('events')
    .select(`
      id, name, status, event_type, event_date, location, description,
      race_categories(id, name, max_slots),
      registrations(id, payment_status, checked_in)
    `)
    .eq('organizer_id', organizerId)
    .order('event_date', { ascending: false })

  if (error) console.error('Error fetching events:', error)

  const now = new Date()
  const upcoming = events?.filter(e => new Date(e.event_date) >= now) || []
  const past = events?.filter(e => new Date(e.event_date) < now) || []

  const fmtDate = (d: string) =>
    new Date(d).toLocaleDateString('en-MY', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })

  const EventRow = ({ event }: { event: NonNullable<typeof events>[0] }) => {
    const regs = event.registrations || []
    const paid = regs.filter((r: { payment_status: string }) => isConfirmedStatus(r.payment_status)).length
    const checkedIn = regs.filter((r: { checked_in: boolean }) => r.checked_in).length
    const cats = event.race_categories || []
    const totalCap = cats.reduce((a: number, c: { max_slots?: number | null }) => a + (c.max_slots || 0), 0)
    const fillPct = totalCap > 0 ? Math.round((regs.length / totalCap) * 100) : 0
    const daysLeft = Math.ceil((new Date(event.event_date).getTime() - now.getTime()) / (1000 * 60 * 60 * 24))

    return (
      <li className={cn('grid grid-cols-1 gap-3 px-6 py-4', COLUMNS)}>
        <div className="min-w-0">
          <Link href={`/organizer/events/${event.id}`} className="block text-base font-semibold wrap-break-word underline-offset-4 hover:underline">
            {event.name}
          </Link>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[13px] text-muted-foreground">
            <span className="flex items-center gap-1.5">
              <Calendar aria-hidden="true" className="size-3.5 shrink-0" />
              {fmtDate(event.event_date)}
              {daysLeft > 0 && daysLeft < 60 && <span>· in {daysLeft} days</span>}
            </span>
            {event.location && (
              <span className="flex min-w-0 items-center gap-1.5">
                <MapPin aria-hidden="true" className="size-3.5 shrink-0" />
                {event.location}
              </span>
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5"><StatusTag status={event.status} /><EventTypeTag eventType={event.event_type} /></div>
        <div className="grid grid-cols-3 gap-2 @4xl:contents">
          {[
            { label: 'Registered', value: regs.length },
            { label: 'Confirmed', value: paid },
            { label: 'Checked in', value: checkedIn },
          ].map(stat => (
            <div key={stat.label} className="@4xl:text-right">
              <p className="text-[13px] text-muted-foreground @4xl:sr-only">{stat.label}</p>
              <p className="text-base font-semibold tabular-nums">{stat.value.toLocaleString()}</p>
            </div>
          ))}
        </div>
        <div className="min-w-0">
          {totalCap > 0 ? (
            <>
              <Progress
                value={regs.length > 0 ? Math.min(Math.max(fillPct, 1), 100) : 0}
                aria-label={`Places taken in ${event.name}`}
                className={cn(fillPct >= 90 && '[&>div]:bg-warning')}
              />
              <p className="mt-1.5 text-[13px] tabular-nums text-muted-foreground">
                {regs.length.toLocaleString()} of {totalCap.toLocaleString()} places · {cats.length} {cats.length === 1 ? 'category' : 'categories'}
              </p>
            </>
          ) : (
            <p className="text-[13px] text-muted-foreground">{cats.length} {cats.length === 1 ? 'category' : 'categories'} · no limit</p>
          )}
        </div>
        <div className="flex items-center gap-2 @4xl:justify-end">
          <Button asChild variant="ghost" className="@max-4xl:order-1">
            <Link href={`/organizer/events/${event.id}/checkin`}>
              <QrCode />
              Check-in
            </Link>
          </Button>
          <Button asChild variant="secondary">
            <Link href={`/organizer/events/${event.id}`}>
              Manage
              <ArrowRight />
            </Link>
          </Button>
        </div>
      </li>
    )
  }

  const eventSection = (id: string, title: string, list: typeof upcoming) => (
    <section aria-labelledby={id}>
      <h2 id={id} className="mb-2.5 text-lg leading-snug font-semibold">
        {title} <span className="ml-1 font-normal text-muted-foreground tabular-nums">{list.length}</span>
      </h2>
      <Card className="@container gap-0 py-2">
        <EventListHeader />
        <ul className="divide-y divide-border">
          {list.map(event => <EventRow key={event.id} event={event} />)}
        </ul>
      </Card>
    </section>
  )

  const totalRunners = events?.reduce((a, e) => a + (e.registrations?.length || 0), 0) ?? 0
  const publishedCount = events?.filter(e => e.status === 'published').length ?? 0

  return (
    <div className={PAGE}>
      <PageHeader
        title="Events"
        description={
          events && events.length > 0
            ? `${events.length} events · ${publishedCount} published · ${upcoming.length} upcoming · ${totalRunners.toLocaleString()} runners`
            : undefined
        }
      />

      {upcoming.length > 0 && eventSection('upcoming-title', 'Upcoming', upcoming)}
      {past.length > 0 && eventSection('past-title', 'Past', past)}

      {(!events || events.length === 0) && (
        <EmptyState
          icon={CalendarPlus}
          title="No events yet"
          action={
            <Button asChild>
              <Link href="/organizer/events/new">
                <Plus />
                Create event
              </Link>
            </Button>
          }
        >
          Create your first event to add categories and start taking registrations
        </EmptyState>
      )}
    </div>
  )
}
