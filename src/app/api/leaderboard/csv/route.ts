import { createClient } from '@/lib/supabase/server'
import { formatFinishTime } from '@/lib/physical-leaderboard'
import { rowsToCsv } from '@/lib/utils'
import { NextRequest, NextResponse } from 'next/server'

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
  const hasCategory = Boolean(category_id && category_id !== 'all')

  const csvHeaders = {
    'Content-Type': 'text/csv',
    'Content-Disposition': `attachment; filename="leaderboard-${new Date().toISOString().slice(0, 10)}.csv"`,
  }

  if (event_type === 'physical') {
    let query = supabase.from('leaderboard_physical').select('*').limit(500)
    if (hasEvent) {
      query = query.eq('event_id', event_id)
    }
    if (hasGender) {
      query = query.eq('gender', gender)
    }
    if (hasCategory) {
      query = query.eq('category_id', category_id)
    }

    const { data, error } = await query.order('rank', { ascending: true })
    if (error) {
      return NextResponse.json({ error: 'Failed to export leaderboard' }, { status: 500 })
    }

    const csv = rowsToCsv(
      ['Rank', 'BIB', 'Name', 'Finish Time', 'Category', 'Gender'],
      (data || []).map((row: Record<string, unknown>) => {
        const formatted = formatFinishTime(row.finish_time_sec as number | null | undefined)
        return [
          row.rank,
          row.bib_number || '',
          row.full_name,
          formatted === '—' ? '' : formatted,
          row.category_name || '',
          row.gender || '',
        ]
      })
    )

    return new NextResponse(csv + '\n', { headers: csvHeaders })
  }

  if (event_type === 'all') {
    let physicalQuery = supabase.from('leaderboard_physical').select('*').limit(500)
    if (hasEvent) physicalQuery = physicalQuery.eq('event_id', event_id)
    if (hasGender) physicalQuery = physicalQuery.eq('gender', gender)
    if (hasCategory) physicalQuery = physicalQuery.eq('category_id', category_id)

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
          if (hasGender) vq = vq.eq('gender', gender)
          if (hasCategory) vq = vq.eq('category_id', category_id)
          return vq.order('rank', { ascending: true })
        })()
      : Promise.resolve({ data: [] as Record<string, unknown>[], error: null })

    const [physicalRes, virtualRes] = await Promise.all([
      physicalQuery.order('rank', { ascending: true }),
      virtualPromise,
    ])

    if (physicalRes.error || virtualRes.error) {
      return NextResponse.json({ error: 'Failed to export leaderboard' }, { status: 500 })
    }

    const mergedRows = [
      ...(physicalRes.data || []).map((row: Record<string, unknown>) => {
        const formatted = formatFinishTime(row.finish_time_sec as number | null | undefined)
        return [
          row.rank,
          row.bib_number || '',
          row.full_name,
          formatted === '—' ? '' : formatted,
          row.category_name || '',
          row.gender || '',
        ]
      }),
      ...(virtualRes.data || []).map((row: Record<string, unknown>) => [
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
  if (hasGender) {
    query = query.eq('gender', gender)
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
    (data || []).map((row: Record<string, unknown>) => [row.rank, row.full_name, row.total_km, row.gender || ''])
  )

  return new NextResponse(csv + '\n', { headers: csvHeaders })
}
