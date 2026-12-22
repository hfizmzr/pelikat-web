import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { OrganizerCheckin } from '@/components/repc/organizer-checkin'
import { ScannerLinksDialog } from '@/components/repc/scanner-links-dialog'
import { ShirtStock } from '@/components/repc/shirt-stock'
import { MERCH_SIZE_PRESETS } from '@/lib/merch'
import { createClient } from '@/lib/supabase/server'

export const metadata: Metadata = {
  title: 'Check-in - Pelikat',
  description: 'Scan runners in and hand over race kits',
}

const sizeRank = (size: string) => {
  const index = (MERCH_SIZE_PRESETS as readonly string[]).indexOf(size)
  return index === -1 ? MERCH_SIZE_PRESETS.length : index
}

export default async function OrganizerCheckinPage({ params }: { params: Promise<{ id: string }> }) {
  const [{ id: eventId }, supabase] = await Promise.all([params, createClient()])

  const [{ data: event, error }, { data: inventory }] = await Promise.all([
    supabase.from('events').select('name, event_date').eq('id', eventId).maybeSingle(),
    supabase.from('event_shirt_inventory').select('size, initial_qty, claimed_qty').eq('event_id', eventId),
  ])
  // Only a missing event is a 404 (22P02: the id is not a uuid). After a failed
  // read the scanner still works, so never take it away on race day: this also
  // runs again after every check-in.
  if (error) console.error('check-in page event lookup error:', { message: error.message, eventId })
  if (!event && (!error || error.code === '22P02')) notFound()

  const stock = (inventory ?? [])
    .map((row) => ({ size: row.size as string, remaining: (row.initial_qty ?? 0) - (row.claimed_qty ?? 0) }))
    .sort((a, b) => sizeRank(a.size) - sizeRank(b.size))

  return (
    <div className="space-y-6 px-4 sm:px-6 py-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h1 className="text-3xl font-medium tracking-tight">Check-in dashboard</h1>
          <p className="text-muted-foreground">
            {event
              ? `${event.name} · ${new Date(event.event_date).toLocaleDateString('en-MY', { day: 'numeric', month: 'short', year: 'numeric' })}`
              : 'Could not load the event details. You can still check runners in.'}
          </p>
        </div>
        <ScannerLinksDialog eventId={eventId} eventName={event?.name} />
      </div>

      <ShirtStock stock={stock} />

      <OrganizerCheckin eventId={eventId} />
    </div>
  )
}
