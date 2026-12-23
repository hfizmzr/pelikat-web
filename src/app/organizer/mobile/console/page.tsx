import { CalendarX, QrCode, Tags, Trophy, Users } from "lucide-react"
import { cookies } from 'next/headers'
import { createServerClient } from '@supabase/ssr'
import { isConfirmedStatus } from '@/lib/registration-status'
import Link from 'next/link'
import { EmptyState } from '@/components/app/empty-state'
import { ListRow } from '@/components/app/list-row'
import { StatTile } from '@/components/app/stat-tile'
import { MobileHeader, RaceHero } from '@/components/organizer/mobile-parts'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import { RACE_CONSOLE_STATUSES, isRaceDay, malaysiaToday } from '@/lib/event-dates'

async function getActiveEventOpsData() {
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

  // The nearest race that is today or still ahead (Malaysian date). Without
  // the date bound this picked the oldest published event, past or not.
  const today = malaysiaToday()
  const { data: activeEvent } = await supabase
    .from('events')
    .select(`
      id, name, status, event_date, location,
      race_categories(id, name, max_slots, bib_prefix),
      registrations(id, payment_status, checked_in, created_at, category_id)
    `)
    .eq('organizer_id', organizerId)
    .in('status', [...RACE_CONSOLE_STATUSES])
    .gte('event_date', today)
    .order('event_date', { ascending: true })
    .order('id', { ascending: true }) // tie-breaker shared with home and scanner
    .limit(1)
    .maybeSingle()

  if (!activeEvent) return null

  const regs = (activeEvent.registrations || []) as Array<{
    id: string
    payment_status: string
    checked_in: boolean
    created_at: string
    category_id: string | null  }>
  const cats = (activeEvent.race_categories || []) as Array<{
    id: string
    name: string
    max_slots: number
    bib_prefix: string
  }>

  const totalRegs = regs.length
  const checkedIn = regs.filter((r) => r.checked_in).length
  const paid = regs.filter((r) => isConfirmedStatus(r.payment_status)).length
  const pending = regs.filter((r) => r.payment_status === 'pending').length
  const checkInRate = totalRegs > 0 ? Math.round((checkedIn / totalRegs) * 100) : 0

  // Category breakdown
  const catBreakdown = cats.map((cat) => {
    const catRegs = regs.filter((r) => r.category_id === cat.id)
    return {
      id: cat.id,
      name: cat.name,
      maxSlots: cat.max_slots || 0,
      registered: catRegs.length,
      checkedIn: catRegs.filter((r) => r.checked_in).length,
      fillPct: cat.max_slots ? Math.round((catRegs.length / cat.max_slots) * 100) : 0,
    }
  })

  // Recent check-ins (last 10 checked-in regs)
  const recentCheckins = regs
    .filter((r) => r.checked_in)
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
    .slice(0, 5)

  return {
    event: {
      id: activeEvent.id,
      name: activeEvent.name,
      status: activeEvent.status,
      date: activeEvent.event_date,
      location: activeEvent.location,
      raceDay: isRaceDay(activeEvent.event_date, today),
    },
    totalRegs,
    checkedIn,
    paid,
    pending,
    checkInRate,
    catBreakdown,
    recentCheckins: recentCheckins.length,
  }
}

export default async function OrganizerMobileConsolePage() {
  const data = await getActiveEventOpsData()

  if (!data) {
    return (
      <div className="flex w-full flex-col">
        <MobileHeader title="Race console" />
        <div className="px-4 pt-2 pb-8">
          <EmptyState
            icon={CalendarX}
            title="No upcoming event"
            action={
              <Button asChild>
                <Link href="/organizer/mobile/events">View events</Link>
              </Button>
            }
          >
            Publish an event to see it here on race day
          </EmptyState>
        </div>
      </div>
    )
  }

  const { event, totalRegs, checkedIn, paid, pending, checkInRate, catBreakdown } = data

  return (
    <div className="flex w-full flex-col">
      <MobileHeader
        title="Race console"
        action={
          <Button asChild>
            <Link href={`/organizer/mobile/scanner?event=${event.id}`}>
              <QrCode />
              Scan
            </Link>
          </Button>
        }
      />

      <div className="flex flex-col gap-6 px-4 pt-2 pb-8">
        <RaceHero
          name={event.name}
          date={event.date}
          location={event.location}
          raceDay={event.raceDay}
          checkedIn={checkedIn}
          registered={totalRegs}
          checkInRate={checkInRate}
        />

        <section aria-labelledby="race-status">
          <h2 id="race-status" className="mb-3 text-lg leading-snug font-semibold">Race-day status</h2>
          <div className="grid grid-cols-2 gap-3">
            <StatTile label="Checked in" value={checkedIn.toLocaleString()} hint={`${checkInRate}% of ${totalRegs} runners`} />
            <StatTile label="Still to check in" value={(totalRegs - checkedIn).toLocaleString()} hint="Awaiting kit collection" />
            <StatTile label="Confirmed" value={paid.toLocaleString()} hint={`${pending} pending payment`} />
            <StatTile
              label="Registered"
              value={totalRegs.toLocaleString()}
              hint={`${catBreakdown.length} ${catBreakdown.length === 1 ? 'category' : 'categories'}`}
            />
          </div>
        </section>

        {catBreakdown.length > 0 && (
          <section aria-labelledby="race-categories">
            <h2 id="race-categories" className="mb-3 text-lg leading-snug font-semibold">Categories</h2>
            <ul className="divide-y divide-border rounded-3xl bg-card px-5 py-1">
              {catBreakdown.map((cat) => (
                <li key={cat.id} className="py-4">
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="min-w-0 font-medium wrap-break-word">{cat.name}</span>
                    <span className="shrink-0 text-sm font-medium tabular-nums">{cat.fillPct}%</span>
                  </div>
                  <Progress value={Math.min(cat.fillPct, 100)} aria-label={`Places taken in ${cat.name}`} className="mt-2" />
                  <p className="mt-1.5 text-[13px] tabular-nums text-muted-foreground">
                    {cat.registered} registered · {cat.checkedIn} checked in
                  </p>
                </li>
              ))}
            </ul>
          </section>
        )}

        <nav aria-label="Event tools" className="flex flex-col rounded-3xl bg-card p-2">
          <ListRow href={`/organizer/events/${event.id}/checkin`} icon={QrCode} title="Check-in" />
          <ListRow href={`/organizer/events/${event.id}/registrations`} icon={Users} title="Registrations" />
          <ListRow href={`/organizer/events/${event.id}/leaderboard`} icon={Trophy} title="Leaderboard" />
          <ListRow href={`/organizer/events/${event.id}/categories`} icon={Tags} title="Race categories" />
        </nav>
      </div>
    </div>
  )
}
