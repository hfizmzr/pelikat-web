import { PageHeader } from '@/components/app/page-header'
import { StatTile } from '@/components/app/stat-tile'
import { StatusTag } from '@/components/ui/status-tag'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ArrowLeft, QrCode, Users } from 'lucide-react'
import { createClient } from '@/lib/supabase/server'
import { RepcInventoryForm } from '@/components/events/repc-inventory-form'
import { getSafeRunnerProfiles } from '@/lib/runner-profiles-safe'
import { MERCH_SIZE_PRESETS } from '@/lib/merch'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import type { Metadata } from 'next'
import { CollectionLog, COLLECTION_LOG_COLUMNS, type CollectionLogRow } from '@/components/repc/collection-log'
import { ScannerLinksDialog } from '@/components/repc/scanner-links-dialog'

export const metadata: Metadata = {
  title: 'REPC inventory - Pelikat',
  description: 'Race entry pack collection inventory management',
}

const SHIRT_SIZES = MERCH_SIZE_PRESETS

type ShirtSize = (typeof SHIRT_SIZES)[number]

type RunnerProfile = {
  t_shirt_size: string | null
}

type RegistrationWithProfile = {
  id: string
  checked_in: boolean | null
  runner_profiles: RunnerProfile | RunnerProfile[] | null
}

type InventoryRecord = {
  size: string
  initial_qty: number | null
  claimed_qty: number | null
}

function getRunnerProfile(registration: RegistrationWithProfile) {
  const profile = registration.runner_profiles
  return Array.isArray(profile) ? profile[0] : profile
}

function normalizeSize(size: unknown): ShirtSize | null {
  if (typeof size !== 'string') return null
  const normalized = size.toUpperCase()
  return SHIRT_SIZES.includes(normalized as ShirtSize) ? (normalized as ShirtSize) : null
}

export default async function OrganizerEventRepcPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const [{ id }, supabase] = await Promise.all([
    params,
    createClient(),
  ])

  const { data: event } = await supabase
    .from('events')
    .select('id, name, event_date, status')
    .eq('id', id)
    .single()

  if (!event) {
    notFound()
  }

  const [{ data: inventory }, { data: registrations }, { data: collections }] = await Promise.all([
    supabase
      .from('event_shirt_inventory')
      .select('size, initial_qty, claimed_qty')
      .eq('event_id', id)
      .order('size', { ascending: true }),
    supabase
      .from('registrations')
      .select('id, checked_in, runner_id')
      .eq('event_id', id),
    supabase
      .from('repc_collections')
      .select(COLLECTION_LOG_COLUMNS)
      .eq('event_id', id)
      .order('collected_at', { ascending: false })
      .limit(200),
  ])

  // Re-attach runner data via the organizer-safe view (raw
  // runner_profiles rows / embeds are no longer organizer-readable)
  const profileById = await getSafeRunnerProfiles(
    supabase,
    (registrations ?? []).map(reg => (reg as { runner_id?: string | null }).runner_id)
  )

  const inventoryRows = (inventory ?? []) as InventoryRecord[]
  const registrationRows = (registrations ?? []).map((reg) => ({
    ...reg,
    runner_profiles: profileById.get((reg as { runner_id?: string | null }).runner_id ?? '') ?? null,
  })) as RegistrationWithProfile[]

  const inventoryBySize = new Map(
    inventoryRows.map((row) => [
      row.size,
      {
        initialQty: row.initial_qty ?? 0,
        claimedQty: row.claimed_qty ?? 0,
      },
    ])
  )

  const demandBySize = new Map<ShirtSize, number>(SHIRT_SIZES.map((size) => [size, 0]))
  let missingShirtSize = 0
  let checkedIn = 0

  for (const registration of registrationRows) {
    if (registration.checked_in) checkedIn += 1

    const size = normalizeSize(getRunnerProfile(registration)?.t_shirt_size)
    if (size) {
      demandBySize.set(size, (demandBySize.get(size) ?? 0) + 1)
    } else {
      missingShirtSize += 1
    }
  }

  const rows = SHIRT_SIZES.map((size) => {
    const stock = inventoryBySize.get(size)

    return {
      size,
      demand: demandBySize.get(size) ?? 0,
      initialQty: stock?.initialQty ?? 0,
      claimedQty: stock?.claimedQty ?? 0,
    }
  })

  const totalRegistered = registrationRows.length
  const totalPrepared = rows.reduce((sum, row) => sum + row.initialQty, 0)
  const totalClaimed = rows.reduce((sum, row) => sum + row.claimedQty, 0)
  const totalRemaining = rows.reduce(
    (sum, row) => sum + Math.max(row.initialQty - row.claimedQty, 0),
    0
  )

  return (
    <div className="mx-auto flex w-full max-w-[1440px] flex-col gap-5 px-4 pt-2 pb-8 sm:px-6">
      <div className="flex items-start gap-2">
        <Button asChild variant="ghost" size="icon" className="-ml-2 shrink-0">
          <Link href={`/organizer/events/${event.id}`} aria-label={`Back to ${event.name}`}>
            <ArrowLeft />
          </Link>
        </Button>
        <PageHeader
          className="flex-1"
          title="REPC inventory"
          description={
            <span className="flex flex-wrap items-center gap-2">
              {event.name}
              <StatusTag status={event.status} />
            </span>
          }
          actions={
            <>
              <ScannerLinksDialog eventId={event.id} eventName={event.name} />
              <Button asChild variant="outline">
                <Link href={`/organizer/events/${event.id}/registrations`}>
                  <Users />
                  Registrations
                </Link>
              </Button>
              <Button asChild>
                <Link href={`/organizer/events/${event.id}/checkin`}>
                  <QrCode />
                  Scanner
                </Link>
              </Button>
            </>
          }
        />
      </div>

      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        <StatTile label="Registered" value={totalRegistered.toLocaleString()} />
        <StatTile label="Prepared shirts" value={totalPrepared.toLocaleString()} />
        <StatTile label="Claimed shirts" value={totalClaimed.toLocaleString()} />
        <StatTile label="Remaining" value={totalRemaining.toLocaleString()} />
      </div>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_360px]">
        <Card>
          <CardHeader>
            <CardTitle className="text-lg"><h2>Shirt inventory</h2></CardTitle>
            <CardDescription>Quantities are checked against shirts already claimed.</CardDescription>
          </CardHeader>
          <CardContent>
            <RepcInventoryForm eventId={event.id} rows={rows} />
          </CardContent>
        </Card>

        <div className="space-y-5">
          <Card>
            <CardHeader>
              <CardTitle className="text-lg"><h2>REPC status</h2></CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex items-center justify-between">
                <span className="text-sm text-muted-foreground">Checked in</span>
                <span className="font-medium">
                  {checkedIn} / {totalRegistered}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-sm text-muted-foreground">Missing shirt size</span>
                <span className="font-medium">{missingShirtSize}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-sm text-muted-foreground">Event date</span>
                <span className="font-medium">
                  {new Date(event.event_date).toLocaleDateString('en-MY', { day: 'numeric', month: 'short', year: 'numeric' })}
                </span>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-lg"><h2>Size demand</h2></CardTitle>
              <CardDescription>Runner profile shirt sizes for this event.</CardDescription>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Size</TableHead>
                    <TableHead className="text-right">Requested</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((row) => (
                    <TableRow key={row.size}>
                      <TableCell className="font-medium">{row.size}</TableCell>
                      <TableCell className="text-right">{row.demand}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg"><h2>Collection log</h2></CardTitle>
          <CardDescription>
            Who collected each race kit, and which staff member or scanner link handed it over. Latest 200.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <CollectionLog rows={(collections ?? []) as CollectionLogRow[]} />
        </CardContent>
      </Card>
    </div>
  )
}
