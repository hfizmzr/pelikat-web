import { StatusTag, statusLabel, type StatusTone } from '@/components/ui/status-tag'
import { EventTypeTag } from '@/components/events/event-type-tag'
import { EmptyState } from '@/components/app/empty-state'
import { MobileHeader } from '@/components/organizer/mobile-parts'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import { malaysiaToday } from '@/lib/event-dates'
import { Calendar, CalendarX, Images, MapPin, Plus, QrCode } from "lucide-react"
import { cookies } from 'next/headers'
import { createServerClient } from '@supabase/ssr'
import Link from 'next/link'

async function getOrganizerEvents() {
  const cookieStore = await cookies()
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() { return cookieStore.getAll() },
        setAll() {},
      },
    }
  )

  const { data: { user } } = await supabase.auth.getUser()
  const organizerId = user?.app_metadata?.organizer_id
  if (!organizerId) return []

  const { data: events } = await supabase
    .from('events')
    .select(`
      id, name, status, event_type, event_date, location, description,
      race_categories(id, name, max_slots),
      registrations(id, payment_status, checked_in)
    `)
    .eq('organizer_id', organizerId)
    .order('event_date', { ascending: false })

  return (events || []).map((e) => {
    const regs = (e.registrations || []) as Array<{ payment_status: string; checked_in: boolean }>
    const cats = (e.race_categories || []) as Array<{ id: string; name: string; max_slots: number }>
    const totalSlots = cats.reduce((a, c) => a + (c.max_slots || 0), 0)
    const checkedIn = regs.filter((r) => r.checked_in).length
    const registered = regs.length
    const checkInPct = registered > 0 ? Math.round((checkedIn / registered) * 100) : 0

    return {
      id: e.id,
      name: e.name,
      status: e.status,
      eventType: e.event_type,
      date: e.event_date,
      location: e.location,
      totalSlots,
      registered,
      checkedIn,
      checkInPct,
      catCount: cats.length,
    }
  })
}

function statusChip(status: string) {
  const labels: Record<string, string> = { active: 'Live', published: 'Open', completed: 'Done' }
  const tones: Record<string, StatusTone> = { active: 'success', published: 'success', draft: 'neutral', completed: 'neutral', closed: 'neutral', cancelled: 'destructive' }
  return <StatusTag tone={tones[status] ?? 'neutral'}>{labels[status] ?? statusLabel(status)}</StatusTag>
}

function PhotosLink({ event, className }: { event: { id: string; name: string }; className?: string }) {
  return (
    <Button asChild variant="outline" className={className}>
      <Link href={`/organizer/events/${event.id}/photos`} aria-label={`Photos of ${event.name}`}>
        <Images />
        Photos
      </Link>
    </Button>
  )
}

const formatDate = (date: string) =>
  new Date(date).toLocaleDateString('en-MY', { day: 'numeric', month: 'short', year: 'numeric' })

export default async function OrganizerMobileEventsPage() {
  const events = await getOrganizerEvents()
  // Compare Malaysian calendar dates: `new Date(date) >= now` moved a race
  // into Past at 08:00 on race morning (event_date parses as UTC midnight).
  // Drafts stay listed here; this is the organizer's own event list.
  const today = malaysiaToday()
  const upcoming = events.filter((e) => e.date >= today)
  const past = events.filter((e) => e.date < today)

  return (
    <div className="flex w-full flex-col">
      <MobileHeader
        title="My events"
        description={`${events.length} total · ${upcoming.length} upcoming`}
        action={
          <Button asChild>
            <Link href="/organizer/mobile/events/new">
              <Plus />
              New
            </Link>
          </Button>
        }
      />

      <div className="flex flex-col gap-6 px-4 pt-2 pb-8">
        {upcoming.length > 0 && (
          <section aria-labelledby="upcoming-events">
            <h2 id="upcoming-events" className="mb-3 text-lg leading-snug font-semibold">Upcoming</h2>
            <ul className="flex flex-col gap-3">
              {upcoming.map((event) => (
                <li key={event.id} className="rounded-3xl bg-card p-5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {statusChip(event.status)}
                    <EventTypeTag eventType={event.eventType} />
                  </div>
                  <h3 className="mt-2.5 text-lg leading-snug font-semibold text-balance wrap-break-word">{event.name}</h3>
                  <p className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-[13px] text-muted-foreground">
                    <span className="flex items-center gap-1.5">
                      <Calendar aria-hidden="true" className="size-3.5 shrink-0" />
                      {formatDate(event.date)}
                    </span>
                    {event.location && (
                      <span className="flex items-center gap-1.5">
                        <MapPin aria-hidden="true" className="size-3.5 shrink-0" />
                        {event.location}
                      </span>
                    )}
                  </p>

                  <Progress value={event.checkInPct} aria-label={`Checked in at ${event.name}`} className="mt-4" />
                  <p className="mt-1.5 flex justify-between gap-3 text-[13px] tabular-nums text-muted-foreground">
                    <span>{event.checkedIn} / {event.registered} checked in</span>
                    <span className="font-medium text-foreground">{event.checkInPct}%</span>
                  </p>

                  <div className="mt-4 flex gap-2">
                    <Button asChild variant="secondary" className="flex-1">
                      <Link href={`/organizer/mobile/scanner?event=${event.id}`}>
                        <QrCode />
                        Check-in
                      </Link>
                    </Button>
                    {event.eventType !== 'virtual' && <PhotosLink event={event} className="flex-1" />}
                  </div>
                </li>
              ))}
            </ul>
          </section>
        )}

        {past.length > 0 && (
          <section aria-labelledby="past-events">
            <h2 id="past-events" className="mb-3 text-lg leading-snug font-semibold">Past events</h2>
            <ul className="divide-y divide-border rounded-3xl bg-card px-5 py-1">
              {past.map((event) => (
                <li key={event.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 py-4">
                  <div className="min-w-0 basis-full">
                    <h3 className="font-medium wrap-break-word">{event.name}</h3>
                    <p className="text-[13px] text-muted-foreground">
                      {formatDate(event.date)} · {event.registered} runners
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {statusChip(event.status)}
                    <EventTypeTag eventType={event.eventType} />
                  </div>
                  {event.eventType !== 'virtual' && <PhotosLink event={event} />}
                </li>
              ))}
            </ul>
          </section>
        )}

        {events.length === 0 && (
          <EmptyState
            icon={CalendarX}
            title="No events yet"
            action={
              <Button asChild>
                <Link href="/organizer/mobile/events/new">Create event</Link>
              </Button>
            }
          >
            Create your first running event
          </EmptyState>
        )}
      </div>
    </div>
  )
}
