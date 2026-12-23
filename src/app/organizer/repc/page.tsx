import { MapPin, QrCode } from "lucide-react"
import { PageHeader } from '@/components/app/page-header'
import { StatTile } from '@/components/app/stat-tile'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Progress } from '@/components/ui/progress'
import { createClient } from '@/lib/supabase/server'
import { formatDay, malaysiaToday } from '@/lib/event-dates'
import { isConfirmedStatus } from '@/lib/registration-status'
import Link from 'next/link'
import type { Metadata } from 'next'

export const metadata: Metadata = {
  title: 'Kit collection - Pelikat',
  description: 'Race entry pack collection station management and check-in tracking',
}

export default async function OrganizerRepcPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  const organizerId = user?.app_metadata?.organizer_id

  // Get all events with check-in stats
  const { data: events } = await supabase
    .from('events')
    .select(`
      id, name, status, event_date, location,
      registrations(id, checked_in, payment_status)
    `)
    .eq('organizer_id', organizerId)
    .eq('status', 'published')
    .order('event_date', { ascending: true })

  // Calendar dates, so an event stays listed until the end of its race day.
  const today = malaysiaToday()
  const activeEvents = events?.filter(e => e.event_date >= today) || []

  const totalPaid = events?.flatMap(e => e.registrations || []).filter(r => isConfirmedStatus(r.payment_status)).length || 0
  const totalCheckedIn = events?.flatMap(e => e.registrations || []).filter(r => r.checked_in).length || 0
  const overallRate = totalPaid > 0 ? Math.round((totalCheckedIn / totalPaid) * 100) : 0

  return (
    <div className="mx-auto flex w-full max-w-[1440px] flex-col gap-5 px-4 pt-2 pb-8 sm:px-6">
      <PageHeader title="Kit collection" description="Race entry packs collected at the counter, by event" />

      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <StatTile
          label="Collected"
          value={`${overallRate}%`}
          hint={`${totalCheckedIn.toLocaleString()} of ${totalPaid.toLocaleString()} confirmed runners`}
        />
        <StatTile label="Still to collect" value={(totalPaid - totalCheckedIn).toLocaleString()} hint="Confirmed runners without their pack" />
        <StatTile label="Confirmed runners" value={totalPaid.toLocaleString()} hint="Paid or complimentary entries" />
      </div>

      {activeEvents.length > 0 ? (
        <Card role="region" aria-labelledby="kit-events" className="gap-1 px-6 pb-2">
          <h2 id="kit-events" className="text-lg font-semibold">By event</h2>
          <ul className="divide-y divide-border">
            {activeEvents.map(event => {
              const regs = event.registrations || []
              const paid = regs.filter(r => isConfirmedStatus(r.payment_status)).length
              const collected = regs.filter(r => r.checked_in).length
              const rate = paid > 0 ? Math.round((collected / paid) * 100) : 0

              return (
                <li key={event.id} className="grid grid-cols-1 gap-3 py-4 md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_auto] md:items-center md:gap-8">
                  <div className="min-w-0">
                    <p className="font-semibold">{event.name}</p>
                    <p className="mt-0.5 flex items-center gap-1.5 text-[13px] text-muted-foreground">
                      <MapPin className="size-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                      <span>
                        {event.location || 'Location to be announced'} · {formatDay(event.event_date, { day: 'numeric', month: 'short', year: 'numeric' })}
                      </span>
                    </p>
                  </div>
                  <div>
                    <Progress value={Math.min(rate, 100)} aria-label={`${event.name}: ${collected} of ${paid} kits collected`} />
                    <p className="mt-1.5 text-[13px] tabular-nums text-muted-foreground">
                      {collected} of {paid} collected · {paid - collected} to go
                    </p>
                  </div>
                  <Button asChild variant="secondary">
                    <Link href={`/organizer/events/${event.id}/checkin`}>
                      <QrCode />
                      Open check-in
                    </Link>
                  </Button>
                </li>
              )
            })}
          </ul>
        </Card>
      ) : (
        <Card className="items-center gap-1 px-6 py-12 text-center">
          <h2 className="text-lg font-semibold">No upcoming events</h2>
          <p className="text-muted-foreground">Publish an event to track kit collection here</p>
        </Card>
      )}
    </div>
  )
}
