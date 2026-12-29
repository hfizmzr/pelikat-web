import { createClient } from '@/lib/supabase/server'
import { rankWithinFilter } from '@/lib/leaderboard-rank'
import { formatFinishTime, normalizeGender } from '@/lib/physical-leaderboard'
import { rowsToCsv } from '@/lib/utils'
import { NextRequest, NextResponse } from 'next/server'
import { malaysiaToday } from '@/lib/event-dates'

const PAGE_SIZE = 1000

async function fetchAllPhysicalRows(
  supabase: Awaited<ReturnType<typeof createClient>>,
  filters: { eventId?: string; gender?: string; categoryId?: string }
): Promise<{ data: Record<string, unknown>[]; error: unknown }> {
  const all: Record<string, unknown>[] = []
  for (let from = 0; ; from += PAGE_SIZE) {
    let query = supabase
      .from('leaderboard_physical')
      .select('*')
      .order('rank', { ascending: true })
      .order('finish_time_sec', { ascending: true, nullsFirst: false })
      .order('id', { ascending: true })
      .range(from, from + PAGE_SIZE - 1)

    if (filters.eventId) query = query.eq('event_id', filters.eventId)
    if (filters.gender) query = query.eq('gender', filters.gender)
    if (filters.categoryId) query = query.eq('category_id', filters.categoryId)

    const { data, error } = await query
    if (error) return { data: [], error }
    const page = (data || []) as Record<string, unknown>[]
    all.push(...page)
    if (page.length < PAGE_SIZE) break
  }
  return { data: all, error: null }
}

export async function POST(request: NextRequest) {
  const supabase = await createClient()

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const body = await request.json()
  const { event_id, gender, category_id, event_type } = body
  const hasEvent = Boolean(event_id && event_id !== 'all')
  const hasGender = Boolean(gender && gender !== 'all')
  const normalizedGender = hasGender ? (normalizeGender(gender) ?? gender) : undefined
  const hasCategory = Boolean(category_id && category_id !== 'all')

  // Same rank numbers as on screen: a narrowed list counts from 1.
  const withShownRanks = (rows: Record<string, unknown>[]) =>
    normalizedGender || hasCategory
      ? rankWithinFilter(rows as (Record<string, unknown> & { event_id: string; rank: number })[])
      : rows

  const csvHeaders = {
    'Content-Type': 'text/csv',
    'Content-Disposition': `attachment; filename="leaderboard-${malaysiaToday()}.csv"`,
  }

  if (event_type === 'physical') {
    const { data, error } = await fetchAllPhysicalRows(supabase, {
      eventId: hasEvent ? event_id : undefined,
      gender: normalizedGender,
      categoryId: hasCategory ? category_id : undefined,
    })
    if (error) {
      return NextResponse.json({ error: 'Failed to export leaderboard' }, { status: 500 })
    }

    const csv = rowsToCsv(
      ['Rank', 'BIB', 'Name', 'Finish Time', 'Distance KM', 'Category', 'Gender'],
      withShownRanks(data).map((row) => {
        const formatted = formatFinishTime(row.finish_time_sec as number | null | undefined)
        return [
          row.rank,
          row.bib_number || '',
          row.full_name,
          formatted === '—' ? '' : formatted,
          row.total_km ?? '',
          row.category_name || '',
          row.gender || '',
        ]
      })
    )

    return new NextResponse(csv + '\n', { headers: csvHeaders })
  }

  if (event_type === 'all') {
    const physicalPromise = fetchAllPhysicalRows(supabase, {
      eventId: hasEvent ? event_id : undefined,
      gender: normalizedGender,
      categoryId: hasCategory ? category_id : undefined,
    })

    const { data: virtualEvents, error: eventsError } = await supabase
      .from('events')
      .select('id')
      .eq('event_type', 'virtual')
      .eq('results_published', true)

    if (eventsError) {
      return NextResponse.json({ error: 'Failed to export leaderboard' }, { status: 500 })
    }

    const virtualEventIds = (virtualEvents || []).map((e: { id: string }) => e.id)
    const virtualPromise = virtualEventIds.length > 0
      ? (() => {
          let vq = supabase
            .from('leaderboard_virtual')
            .select('*')
            .in('event_id', virtualEventIds)
            .limit(500)
          if (hasEvent) vq = vq.eq('event_id', event_id)
          if (normalizedGender) vq = vq.eq('gender', normalizedGender)
          if (hasCategory) vq = vq.eq('category_id', category_id)
          return vq.order('rank', { ascending: true })
        })()
      : Promise.resolve({ data: [] as Record<string, unknown>[], error: null })

    const [physicalRes, virtualRes] = await Promise.all([
      physicalPromise,
      virtualPromise,
    ])

    if (physicalRes.error || virtualRes.error) {
      return NextResponse.json({ error: 'Failed to export leaderboard' }, { status: 500 })
    }

    const mergedRows = [
      ...withShownRanks(physicalRes.data).map((row) => {
        const formatted = formatFinishTime(row.finish_time_sec as number | null | undefined)
        const result = formatted !== '—'
          ? formatted
          : (row.total_km != null ? `${row.total_km} km` : '')
        return [
          row.rank,
          row.bib_number || '',
          row.full_name,
          result,
          row.category_name || '',
          row.gender || '',
        ]
      }),
      ...withShownRanks(virtualRes.data || []).map((row: Record<string, unknown>) => [
        row.rank,
        '',
        row.full_name,
        row.total_km != null ? `${row.total_km} km` : '',
        row.category_name || '',
        row.gender || '',
      ]),
    ]

    const csv = rowsToCsv(['Rank', 'BIB', 'Name', 'Result', 'Category', 'Gender'], mergedRows)
    return new NextResponse(csv + '\n', { headers: csvHeaders })
  }

  let query = supabase.from('leaderboard_virtual').select('*').limit(500)
  if (hasEvent) {
    query = query.eq('event_id', event_id)
  }
  if (normalizedGender) {
    query = query.eq('gender', normalizedGender)
  }
  if (hasCategory) {
    query = query.eq('category_id', category_id)
  }

  const { data, error } = await query.order('rank', { ascending: true })
  if (error) {
    return NextResponse.json({ error: 'Failed to export leaderboard' }, { status: 500 })
  }

  const csv = rowsToCsv(
    ['Rank', 'Name', 'Total KM', 'Gender'],
    withShownRanks(data || []).map((row: Record<string, unknown>) => [row.rank, row.full_name, row.total_km, row.gender || ''])
  )

  return new NextResponse(csv + '\n', { headers: csvHeaders })
}
