import { PageHeader } from '@/components/app/page-header'
import { StatTile } from '@/components/app/stat-tile'
import { StatusTag } from '@/components/ui/status-tag'
import { createClient } from '@/lib/supabase/server'
import { isConfirmedStatus } from '@/lib/registration-status'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { BarChart3 } from 'lucide-react'
import { notFound } from 'next/navigation'
import { CopyPublicEventLink } from '@/components/events/copy-public-link-button'
import CategoryBreakdownChart, { type CategoryStat } from '@/components/organizer/category-breakdown-chart'
import { getSafeRunnerProfiles } from '@/lib/runner-profiles-safe'
import type { Metadata } from 'next'

export const metadata: Metadata = {
  title: 'Event analytics - Pelikat',
  description: 'Per-event registration analytics',
}

interface Registration {
  id: string
  checked_in: boolean | null
  payment_status: string | null
  runner_profiles: { gender: string | null } | null
  race_categories: { id: string; name: string | null } | null
}

export default async function OrganizerEventAnalyticsPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const [{ id }, supabase] = await Promise.all([
    params,
    createClient(),
  ])

  // 048-review: fetch registrations paginated (PostgREST caps a single
  // request at db.max_rows, default 1000, and silently truncates).
  const PAGE = 1000
  const fetchRegistrations = async () => {
    let all: unknown[] = []
    let from = 0
    while (true) {
      const { data, error } = await supabase
        .from('registrations')
        .select('id, checked_in, payment_status, runner_id, race_categories(id)')
        .eq('event_id', id)
        .range(from, from + PAGE - 1)
      if (error) throw new Error(error.message)
      all = all.concat(data ?? [])
      if (!data || data.length < PAGE) break
      from += PAGE
    }
    return all
  }

  const [regsData, eventResponse] = await Promise.all([
    fetchRegistrations(),
    supabase
      .from('events')
      .select('id, name, event_date, location, status, slug, race_categories(id, name, price)')
      .eq('id', id)
      .single()
  ])

  const event = eventResponse.data

  if (!event) {
    notFound()
  }

  // Re-attach runner gender via the organizer-safe view (raw
  // runner_profiles rows / embeds are no longer organizer-readable)
  const profileById = await getSafeRunnerProfiles(
    supabase,
    regsData.map(reg => (reg as { runner_id?: string | null }).runner_id)
  )
  const registrations = (regsData as unknown as Registration[]).map((reg) => ({
    ...reg,
    runner_profiles: { gender: profileById.get((reg as unknown as { runner_id?: string }).runner_id ?? '')?.gender ?? null },
  }))
  const raceCategories = (event.race_categories ?? []) as { id: string; name: string | null; price: number | null }[]

  // FR-33: registration counts by race category and gender
  const categoryStats: CategoryStat[] = raceCategories.map((cat) => {
    const regs = registrations.filter((r) => r.race_categories?.id === cat.id)
    return {
      name: cat.name ?? 'Unnamed',
      male: regs.filter((r) => r.runner_profiles?.gender === 'M').length,
      female: regs.filter((r) => r.runner_profiles?.gender === 'F').length,
      checkedIn: regs.filter((r) => r.checked_in).length,
    }
  })
  const uncategorised = registrations.filter((r) => !r.race_categories || !raceCategories.some((c) => c.id === r.race_categories?.id))
  if (uncategorised.length > 0) {
    categoryStats.push({
      name: 'Unassigned',
      male: uncategorised.filter((r) => r.runner_profiles?.gender === 'M').length,
      female: uncategorised.filter((r) => r.runner_profiles?.gender === 'F').length,
      checkedIn: uncategorised.filter((r) => r.checked_in).length,
    })
  }

  const total = registrations.length
  const checkedIn = registrations.filter((r) => r.checked_in).length
  const checkInRate = total > 0 ? Math.round((checkedIn / total) * 100) : 0
  const paid = registrations.filter((r) => isConfirmedStatus(r.payment_status)).length
  const priceById = new Map(raceCategories.map((c) => [c.id, Number(c.price ?? 0)]))
  // Revenue counts only paid registrations (registrations has no recorded
  // payment-amount column, so category price is used for paid rows).
  const revenue = registrations
    .filter((r) => r.payment_status === 'paid')
    .reduce(
      (sum, r) => sum + (priceById.get(r.race_categories?.id ?? '') ?? 0),
      0
    )

  const appUrl =
    process.env.NEXT_PUBLIC_TUNNEL_URL ||
    process.env.NEXT_PUBLIC_APP_URL ||
    'http://localhost:3000'
  const canSharePublicLink = Boolean(event.slug && event.status !== 'draft')

  return (
    <div className="mx-auto flex w-full max-w-[1440px] flex-col gap-5 px-4 pt-2 pb-8 sm:px-6">
      <PageHeader
        back={{ href: `/organizer/events/${id}`, label: `Back to ${event.name}` }}
        title={`Analytics — ${event.name}`}
        description={
          <span className="flex flex-wrap items-center gap-2">
            {new Date(event.event_date).toLocaleDateString('en-MY', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
            <StatusTag status={event.status} />
          </span>
        }
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="Total registrations" value={total.toLocaleString()} hint={`${paid} confirmed`} />
        <StatTile label="Checked in" value={checkedIn.toLocaleString()} hint={`${checkInRate}% check-in rate`} />
        <StatTile label="Categories" value={raceCategories.length} />
        <StatTile compact label="Revenue" value={`RM ${revenue.toLocaleString('en-MY', { maximumFractionDigits: 0 })}`} />
      </div>

      <Card className="gap-4">
        <CardHeader>
          <CardTitle className="text-lg leading-snug">Registrations by race category</CardTitle>
          <CardDescription>
            Broken down by gender and check-in status
          </CardDescription>
        </CardHeader>
        <CardContent className="max-sm:px-3">
          {total === 0 ? (
            <div className="flex flex-col items-center px-3 py-8 text-center">
              <span className="mb-4 flex size-14 items-center justify-center rounded-2xl bg-secondary text-secondary-foreground">
                <BarChart3 aria-hidden="true" className="size-6" />
              </span>
              <p className="font-semibold">No registrations yet</p>
              <p className="mt-1 mb-5 max-w-sm text-sm text-pretty text-muted-foreground">
                {canSharePublicLink
                  ? 'Share your event link to start tracking registrations here.'
                  : 'Publish this event and share your event link to start tracking registrations here.'}
              </p>
              {canSharePublicLink && (
                <CopyPublicEventLink url={`${appUrl}/events/${event.slug}`} />
              )}
            </div>
          ) : (
            <CategoryBreakdownChart data={categoryStats} />
          )}
        </CardContent>
      </Card>
    </div>
  )
}
