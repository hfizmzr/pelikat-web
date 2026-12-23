import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { PageHeader } from '@/components/app/page-header'
import { OrganizerCheckin } from '@/components/repc/organizer-checkin'
import { ScannerLinksDialog } from '@/components/repc/scanner-links-dialog'
import { getCheckinCounts } from '@/lib/checkin-counts'
import { formatDay } from '@/lib/event-dates'
import { createClient } from '@/lib/supabase/server'

export const metadata: Metadata = {
  title: 'Check-in - Pelikat',
  description: 'Scan runners in and hand over race kits',
}

export default async function OrganizerCheckinPage({ params }: { params: Promise<{ id: string }> }) {
  const [{ id: eventId }, supabase] = await Promise.all([params, createClient()])

  const [{ data: event, error }, counts] = await Promise.all([
    supabase.from('events').select('name, event_date').eq('id', eventId).maybeSingle(),
    getCheckinCounts(supabase, eventId),
  ])
  // Only a missing event is a 404 (22P02: the id is not a uuid). After a failed
  // read the scanner still works, so never take it away on race day.
  if (error) console.error('check-in page event lookup error:', { message: error.message, eventId })
  if (!event && (!error || error.code === '22P02')) notFound()

  return (
    <div className="mx-auto flex w-full max-w-[1440px] flex-col gap-5 px-4 pt-2 pb-8 sm:px-6">
      <PageHeader
        title="Check-in"
        description={
          event
            ? `${event.name} · ${formatDay(event.event_date, { day: 'numeric', month: 'short', year: 'numeric' })}`
            : 'Could not load the event details. You can still check runners in.'
        }
        actions={<ScannerLinksDialog eventId={eventId} eventName={event?.name} />}
      />

      <OrganizerCheckin eventId={eventId} initialCounts={counts} />
    </div>
  )
}
