import { Lock } from "lucide-react"
import { EmptyState } from '@/components/app/empty-state'
import { TopBar } from '@/components/app/top-bar'
import { createClient } from '@/lib/supabase/server'
import { LiveLeaderboard, type LeaderboardEntry } from '@/components/gamification/live-leaderboard'
import { EventThemeScope } from '@/components/theme/event-theme-scope'
import { scopedLeaderboardEventId } from './scope'
import { LeaderboardFilters } from './filters'
import { ExportCSV } from './export-csv'
import type { Metadata } from 'next'

export const metadata: Metadata = {
  title: 'Leaderboard - Pelikat',
  description: 'Race and virtual run rankings across all events',
}

interface SearchParams {
  event_id?: string
  gender?: string
  category_id?: string
}

export default async function RunnerLeaderboardPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>
}) {
  const [supabase, { event_id, gender, category_id }] = await Promise.all([
    createClient(),
    searchParams,
  ])

  const { data: { user } } = await supabase.auth.getUser()

  const { data: profile } = await supabase
    .from('runner_profiles')
    .select('id')
    .eq('user_id', user?.id)
    .single()

  const [{ data: events }, { data: categories }] = await Promise.all([
    supabase
      .from('events')
      .select('id, name, results_published, status, event_type')
      .order('event_date', { ascending: false }),
    event_id && event_id !== 'all'
      ? supabase
          .from('race_categories')
          .select('id, name')
          .eq('event_id', event_id)
          .order('name')
      : Promise.resolve({ data: [] }),
  ])

  // FR-69: results are hidden until the organizer publishes them
  const publishedIds = (events ?? []).filter((e) => e.results_published).map((e) => e.id)
  const publishedVirtualIds = (events ?? [])
    .filter((e) => e.results_published && e.event_type === 'virtual')
    .map((e) => e.id)
  const resultsLocked = event_id && event_id !== 'all'
    ? !(events ?? []).some((e) => e.id === event_id && e.results_published)
    : publishedIds.length === 0

  // Theme scope (spec §5.3): only when event_id targets one published event.
  // The events list (already fetched for the filters) is the publication source
  // of truth; the themed row is fetched separately so the mixed view — and the
  // always-run events query — never carries theme_config payload.
  const scopedId = scopedLeaderboardEventId(event_id, events)
  const scopedEvent = scopedId
    ? (
        await supabase
          .from('events')
          .select('id, theme_preset_id, theme_config')
          .eq('id', scopedId)
          .maybeSingle()
      ).data
    : null
  if (scopedId && !scopedEvent) {
    // Fetch failed (RLS/network/no row) — degrade to the neutral scope, but
    // leave a trace instead of swallowing the error silently (Task 12 carry).
    console.warn(`[leaderboard] themed event fetch failed for ${scopedId}`)
  }

  const selectedEvent =
    event_id && event_id !== 'all'
      ? (events ?? []).find((e) => e.id === event_id)
      : null

  let leaderboard: LeaderboardEntry[] | null = null
  if (!resultsLocked) {
    const normalizedGender =
      gender && gender !== 'all'
        ? (gender === 'male' ? 'M' : gender === 'female' ? 'F' : gender)
        : undefined

    if (selectedEvent?.event_type === 'physical') {
      let physicalQuery = supabase
        .from('leaderboard_physical')
        .select('*')
        .eq('event_id', selectedEvent.id)
        .limit(100)

      if (normalizedGender) physicalQuery = physicalQuery.eq('gender', normalizedGender)
      if (category_id && category_id !== 'all') physicalQuery = physicalQuery.eq('category_id', category_id)

      const { data: physicalRows } = await physicalQuery.order('rank', { ascending: true })
      leaderboard = (physicalRows ?? []) as LeaderboardEntry[]
    }

    if (!leaderboard) {
      let virtualRows: LeaderboardEntry[] = []
      const shouldQueryVirtual =
        (event_id && event_id !== 'all') || publishedVirtualIds.length > 0

      if (shouldQueryVirtual) {
        let query = supabase.from('leaderboard_virtual').select('*').limit(50)

        if (event_id && event_id !== 'all') {
          query = query.eq('event_id', event_id)
        } else if (publishedVirtualIds.length > 0) {
          query = query.in('event_id', publishedVirtualIds)
        }
        if (normalizedGender) {
          query = query.eq('gender', normalizedGender)
        }
        if (category_id && category_id !== 'all') {
          query = query.eq('category_id', category_id)
        }

        virtualRows = ((await query.order('rank', { ascending: true })).data ?? []) as LeaderboardEntry[]
      }

      if (!selectedEvent && publishedIds.length > 0) {
        let physicalAll = supabase
          .from('leaderboard_physical')
          .select('*')
          .in('event_id', publishedIds)
          .limit(50)
        if (normalizedGender) physicalAll = physicalAll.eq('gender', normalizedGender)
        if (category_id && category_id !== 'all') physicalAll = physicalAll.eq('category_id', category_id)
        const physicalRows = ((await physicalAll.order('rank', { ascending: true })).data ?? []) as LeaderboardEntry[]
        leaderboard = [...physicalRows, ...virtualRows]
      } else {
        leaderboard = virtualRows
      }
    }
  }

  const rankingsSubtitle =
    selectedEvent?.event_type === 'virtual'
      ? 'Virtual run rankings by total distance'
      : selectedEvent?.event_type === 'physical'
        ? 'Race rankings by recorded distance'
        : 'Rankings across physical and virtual events'

  const content = (
    <div className="flex w-full flex-col">
      <TopBar
        href="/runner"
        title="Leaderboard"
        action={
          <ExportCSV
            eventId={event_id}
            gender={gender}
            categoryId={category_id}
            eventType={selectedEvent ? selectedEvent.event_type : 'all'}
          />
        }
      />

      <div className="flex w-full flex-col gap-4 px-5 pt-1 pb-6">
        <div>
          <h2 className="text-[28px] leading-tight font-semibold tracking-tight text-balance wrap-break-word">
            {selectedEvent ? selectedEvent.name : 'Global rankings'}
          </h2>
          <p className="mt-1 text-[15px] text-muted-foreground">{rankingsSubtitle}</p>
        </div>

        <LeaderboardFilters
          events={events ?? []}
          categories={(categories as { id: string; name: string }[]) ?? []}
          showCategories={!!event_id && event_id !== 'all'}
        />

        {resultsLocked ? (
          <EmptyState icon={Lock} title="Results are not published yet">
            The organizer hasn&apos;t published results for this event yet.
          </EmptyState>
        ) : (
          <LiveLeaderboard
            initialData={leaderboard || []}
            currentRunnerId={profile?.id}
            filters={{
              event_id: event_id && event_id !== 'all' ? event_id : undefined,
              gender: gender && gender !== 'all' ? (gender === 'male' ? 'M' : gender === 'female' ? 'F' : gender) : undefined,
              category_id: category_id && category_id !== 'all' ? category_id : undefined,
            }}
            publishedIds={publishedIds}
            publishedVirtualIds={publishedVirtualIds}
            eventType={selectedEvent?.event_type}
          />
        )}
      </div>
    </div>
  )

  // Single published event → themed scope (spec §5.3); mixed views render
  // content unwrapped — same pattern as the runner event page (Task 11).
  return scopedEvent ? (
    <EventThemeScope event={scopedEvent}>{content}</EventThemeScope>
  ) : content
}
