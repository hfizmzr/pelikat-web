import { leaderboardVersion } from '@/lib/physical-leaderboard-version'
import { createClient } from '@/lib/supabase/server'
import { PageHeader } from '@/components/app/page-header'
import { StatTile } from '@/components/app/stat-tile'
import { Card, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Trophy, Medal, Crown } from 'lucide-react'
import { notFound } from 'next/navigation'
import type { Metadata } from 'next'
import {
  PhysicalLeaderboardManager,
  type PhysicalLeaderboardRow,
} from '@/components/organizer/physical-leaderboard-manager'
import { getSafeRunnerProfiles } from '@/lib/runner-profiles-safe'
import type {
  PhysicalCategoryOption,
  PhysicalRegistrationLookup,
} from '@/lib/physical-leaderboard'

export const metadata: Metadata = {
  title: 'Event leaderboard - Pelikat',
  description: 'Event leaderboard and race rankings',
}

function getRankIcon(rank: number) {
  switch (rank) {
    case 1:
      return <Crown role="img" aria-label="1st" className="size-5 text-warning" />
    case 2:
      return <Medal role="img" aria-label="2nd" className="size-5 text-muted-foreground" />
    case 3:
      return <Medal role="img" aria-label="3rd" className="size-5 text-warning" />
    default:
      return <span className="font-medium tabular-nums text-muted-foreground">#{rank}</span>
  }
}

export default async function OrganizerEventLeaderboardPage({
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
    .select('id, name, event_type, results_published')
    .eq('id', id)
    .single()

  if (!event) {
    notFound()
  }

  const isVirtual = event.event_type === 'virtual'

  if (!isVirtual) {
    const PAGE_SIZE = 1000
    const fetchAllPages = async <T,>(
      fetchPage: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>
    ): Promise<T[]> => {
      const all: T[] = []
      for (let from = 0; ; from += PAGE_SIZE) {
        const { data, error } = await fetchPage(from, from + PAGE_SIZE - 1)
        if (error) throw new Error(error.message)
        const page = data ?? []
        all.push(...page)
        if (page.length < PAGE_SIZE) break
      }
      return all
    }

    const [physicalResults, { data: categories }, registrations] = await Promise.all([
      fetchAllPages((from, to) =>
        supabase
          .from('physical_race_results')
          .select('id, rank, bib_number, runner_name, gender, category_id, category_name, finish_time_sec, distance_km, registration_id, runner_id')
          .eq('event_id', id)
          .order('rank', { ascending: true })
          .order('finish_time_sec', { ascending: true, nullsFirst: false })
          .order('id', { ascending: true })
          .range(from, to)
      ),
      supabase
        .from('race_categories')
        .select('id, name')
        .eq('event_id', id)
        .order('name'),
      fetchAllPages((from, to) =>
        supabase
          .from('registrations')
          .select('id, bib_number, runner_id, guest_name, category_id, race_categories(name)')
          .eq('event_id', id)
          .order('created_at', { ascending: true })
          .order('id', { ascending: true })
          .range(from, to)
      ),
    ])

    const profileById = await getSafeRunnerProfiles(
      supabase,
      registrations.map((reg) => reg.runner_id as string | null)
    )

    const registrationLookups: PhysicalRegistrationLookup[] = registrations.map((reg) => {
      const profile = profileById.get((reg.runner_id as string) ?? '')
      const cat = Array.isArray(reg.race_categories) ? reg.race_categories[0] : reg.race_categories
      return {
        id: reg.id as string,
        bib_number: (reg.bib_number as string | null) ?? null,
        runner_id: (reg.runner_id as string | null) ?? null,
        full_name: profile?.full_name ?? (reg.guest_name as string | null) ?? null,
        gender: profile?.gender ?? null,
        category_id: (reg.category_id as string | null) ?? null,
        category_name: cat?.name ?? null,
        is_guest: !reg.runner_id && !!reg.guest_name,
      }
    })

    return (
      <PhysicalLeaderboardManager
        eventId={event.id}
        eventName={event.name}
        resultsPublished={Boolean(event.results_published)}
        results={physicalResults as PhysicalLeaderboardRow[]}
        resultsVersion={leaderboardVersion(physicalResults as PhysicalLeaderboardRow[])}
        categories={(categories ?? []) as PhysicalCategoryOption[]}
        registrations={registrationLookups}
      />
    )
  }

  const [{ data: leaderboard }, { data: runLogs }] = await Promise.all([
    supabase
      .from('leaderboard_virtual')
      .select('*')
      .eq('event_id', id)
      .order('rank', { ascending: true })
      .limit(20),
    supabase
      .from('run_logs')
      // Organizer embed via the 069 safe view (full-row runner_profiles
      // reads are no longer organizer-readable); view embeds can come
      // back as array or object, normalized at render time below.
      .select('*, runner_profiles_safe(full_name)')
      .eq('event_id', id)
      .order('logged_at', { ascending: false })
      .limit(10),
  ])

  return (
    <div className="mx-auto flex w-full max-w-[1440px] flex-col gap-5 px-4 pt-2 pb-8 sm:px-6">
      <PageHeader
        back={{ href: `/organizer/events/${id}`, label: `Back to ${event.name}` }}
        title="Leaderboard"
        description={`Virtual run leaderboard for ${event.name}`}
      />

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <StatTile label="Total runners" value={leaderboard?.length || 0} className="max-sm:col-span-2" />
        <StatTile
          label="Total distance"
          value={leaderboard?.reduce((acc, l) => acc + Number(l.total_km || 0), 0).toFixed(1) || 0}
          unit="km"
        />
        <StatTile label="Top distance" value={leaderboard?.[0]?.total_km || 0} unit="km" />
      </div>

      <Card className="gap-3 pb-2">
        <CardHeader>
          <CardTitle className="text-lg leading-snug">Top runners</CardTitle>
          <CardDescription>Ranked by total distance</CardDescription>
        </CardHeader>
        {leaderboard && leaderboard.length > 0 ? (
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="w-16 pl-6">Rank</TableHead>
                <TableHead>Runner</TableHead>
                <TableHead className="text-right max-sm:pr-6">Total distance</TableHead>
                <TableHead className="hidden pr-6 text-right sm:table-cell">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {leaderboard.map((entry) => (
                <TableRow key={entry.runner_id}>
                  <TableCell className="pl-6">{getRankIcon(entry.rank)}</TableCell>
                  <TableCell className="font-medium whitespace-normal wrap-break-word">{entry.full_name}</TableCell>
                  <TableCell className="text-right font-semibold tabular-nums max-sm:pr-6">{entry.total_km} km</TableCell>
                  <TableCell className="hidden pr-3 text-right sm:table-cell">
                    <Button variant="ghost">View profile</Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : (
          <div className="px-6 py-10 text-center">
            <span className="mx-auto mb-4 flex size-14 items-center justify-center rounded-2xl bg-secondary text-secondary-foreground">
              <Trophy aria-hidden="true" className="size-6" />
            </span>
            <p className="font-semibold">No leaderboard data yet</p>
            <p className="mt-1 text-sm text-muted-foreground">Runners will appear here after logging their runs</p>
          </div>
        )}
      </Card>

      <Card className="@container gap-3 pb-2">
        <CardHeader>
          <CardTitle className="text-lg leading-snug">Recent run logs</CardTitle>
          <CardDescription>Latest activity</CardDescription>
        </CardHeader>
        {runLogs && runLogs.length > 0 ? (
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="pl-6">Runner</TableHead>
                <TableHead className="text-right">Distance</TableHead>
                <TableHead className="text-right @max-xl:pr-6">Duration</TableHead>
                <TableHead className="hidden pr-6 text-right @xl:table-cell">Logged</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {runLogs.map((log) => {
                const embedded = log.runner_profiles_safe
                const profile = Array.isArray(embedded) ? embedded[0] : embedded
                const logged = new Date(log.logged_at).toLocaleString()
                return (
                  <TableRow key={log.id}>
                    <TableCell className="pl-6 whitespace-normal">
                      <p className="font-medium wrap-break-word">{profile?.full_name || 'Unknown'}</p>
                      <p className="text-[13px] text-muted-foreground @xl:hidden">{logged}</p>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{log.distance_km} km</TableCell>
                    <TableCell className="text-right tabular-nums @max-xl:pr-6">{Math.floor(log.duration_sec / 60)}m {log.duration_sec % 60}s</TableCell>
                    <TableCell className="hidden pr-6 text-right text-muted-foreground @xl:table-cell">{logged}</TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        ) : (
          <p className="px-6 py-8 text-center text-muted-foreground">No run logs yet</p>
        )}
      </Card>
    </div>
  )
}