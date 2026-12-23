import { Calendar, Gauge, Lock, QrCode, ShoppingBag } from "lucide-react"
import { cookies } from 'next/headers'
import { createServerClient } from '@supabase/ssr'
import { isConfirmedStatus } from '@/lib/registration-status'
import Link from 'next/link'
import { EmptyState } from '@/components/app/empty-state'
import { ListRow } from '@/components/app/list-row'
import { StatTile } from '@/components/app/stat-tile'
import { RaceHero } from '@/components/organizer/mobile-parts'
import { Button } from '@/components/ui/button'
import { NotificationBell } from '@/components/notifications/notification-bell'
import { ThemeToggle } from '@/components/theme-toggle'
import { MobileLogoutButton } from '@/components/organizer/mobile-logout-button'
import { BrandLink } from '@/components/brand-mark'
import { isRaceDay, isUpcomingRace, malaysiaToday } from '@/lib/event-dates'

async function getOrganizerDashboardData() {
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

  if (!organizerId) return null

  const [{ data: org }, { data: events }] = await Promise.all([
    supabase.from('organizers').select('name').eq('id', organizerId).maybeSingle(),
    supabase
      .from('events')
      .select(`
        id, name, status, event_date, location,
        race_categories(id, name, max_slots),
        registrations(id, payment_status, checked_in)
      `)
      .eq('organizer_id', organizerId)
      .order('event_date', { ascending: true })
      .order('id', { ascending: true }), // tie-breaker shared with console and scanner
  ])

  // Same rule as the race console, so both screens show the same event. The
  // old filter (`new Date(event_date) >= now` over the 5 *oldest* events)
  // dropped a race at 08:00 on race morning, showed drafts, and missed every
  // upcoming event once an organizer had more than 5.
  const today = malaysiaToday()
  const upcomingEvents = (events || []).filter((e) => isUpcomingRace(e, today))

  const allRegs = (events || []).flatMap((e) => e.registrations || [])
  const totalRunners = allRegs.length
  const checkedIn = allRegs.filter((r) => r.checked_in).length
  const confirmedRunners = allRegs.filter((r) => isConfirmedStatus(r.payment_status)).length

  // Find the next upcoming event
  const nextEvent = upcomingEvents[0]
  const nextEventCats = (nextEvent?.race_categories || []) as Array<{id: string, name: string, max_slots: number}>
  const nextEventRegs = (nextEvent?.registrations || []) as Array<{payment_status: string, checked_in: boolean}>
  const nextEventCheckedIn = nextEventRegs.filter((r) => r.checked_in).length

  return {
    orgName: org?.name || 'My org',
    totalRunners,
    checkedIn,
    confirmedRunners,
    checkInRate: totalRunners > 0 ? Math.round((checkedIn / totalRunners) * 100) : 0,
    nextEvent: nextEvent
      ? {
          id: nextEvent.id,
          name: nextEvent.name,
          date: nextEvent.event_date,
          location: nextEvent.location,
          status: nextEvent.status,
          raceDay: isRaceDay(nextEvent.event_date, today),
          totalSlots: nextEventCats.reduce((a, c) => a + (c.max_slots || 0), 0),
          registered: nextEventRegs.length,
          checkedIn: nextEventCheckedIn,
          checkInRate: nextEventRegs.length > 0 ? Math.round((nextEventCheckedIn / nextEventRegs.length) * 100) : 0,
        }
      : null,
    upcomingCount: upcomingEvents.length,
  }
}


export default async function OrganizerMobileHome() {
  const data = await getOrganizerDashboardData()

  if (!data) {
    return (
      <div className="px-4 py-10">
        <EmptyState
          icon={Lock}
          title="Session expired. Please log in."
          action={
            <Button asChild>
              <Link href="/login">Log in</Link>
            </Button>
          }
        />
      </div>
    )
  }

  const { nextEvent } = data
  const scannerHref = nextEvent ? `/organizer/mobile/scanner?event=${nextEvent.id}` : '/organizer/mobile/scanner'

  return (
    <div className="flex w-full flex-col">
      <header className="sticky top-0 z-40 flex min-h-16 items-center justify-between gap-2 bg-background/95 px-4 backdrop-blur-md">
        <div className="min-w-0">
          {/* The mobile console's own home is the Home tab; the mark leads out
          to the full organizer dashboard (which a home-screen install sends
          straight back here). */}
          <BrandLink href="/organizer" label="Organizer dashboard" className="min-h-11" />
          <p className="-mt-2 truncate text-[13px] leading-5 text-muted-foreground">{data.orgName}</p>
        </div>
        <div className="-mr-2 flex shrink-0 items-center">
          <ThemeToggle className="size-11" />
          <MobileLogoutButton />
          <NotificationBell href="/organizer/notifications" className="size-11" />
        </div>
      </header>

      <div className="flex flex-col gap-6 px-4 pt-2 pb-8">
        {/* This card is one event: its own check-ins, not the org-wide
        figures shown under Race-day status. */}
        {nextEvent && (
          <RaceHero
            name={nextEvent.name}
            date={nextEvent.date}
            location={nextEvent.location}
            raceDay={nextEvent.raceDay}
            checkedIn={nextEvent.checkedIn}
            registered={nextEvent.registered}
            checkInRate={nextEvent.checkInRate}
          >
            <Button
              asChild
              size="lg"
              className="mt-5 w-full bg-hero-foreground text-hero hover:bg-hero-foreground/90 focus-visible:ring-hero-foreground/60"
            >
              <Link href={scannerHref}>
                <QrCode />
                Open scanner
              </Link>
            </Button>
          </RaceHero>
        )}

        <nav aria-label="Shortcuts" className="flex flex-col rounded-3xl bg-card p-2">
          <ListRow href={scannerHref} icon={QrCode} title="Bib scanner" />
          <ListRow href="/organizer/mobile/events" icon={Calendar} title="My events" />
          <ListRow href="/organizer/mobile/console" icon={Gauge} title="Race console" />
          <ListRow href="/organizer/mobile/merch" icon={ShoppingBag} title="Kit inventory" />
        </nav>

        <section aria-labelledby="ops-status">
          <h2 id="ops-status" className="mb-3 text-lg leading-snug font-semibold">Race-day status</h2>
          <div className="grid grid-cols-2 gap-3">
            <StatTile label="Checked in" value={data.checkedIn.toLocaleString()} hint={`${data.checkInRate}% of runners`} />
            <StatTile label="Registered" value={data.totalRunners.toLocaleString()} hint={`${data.confirmedRunners.toLocaleString()} confirmed`} />
            <StatTile label="Upcoming events" value={data.upcomingCount} hint="Published" className="col-span-2" />
          </div>
        </section>
      </div>
    </div>
  )
}
