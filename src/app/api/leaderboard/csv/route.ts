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
  const { event_id, gender, event_type } = body

  if (event_type === 'physical') {
    let query = supabase.from('leaderboard_physical').select('*').limit(500)
    if (event_id && event_id !== 'all') {
      query = query.eq('event_id', event_id)
    }
    if (gender && gender !== 'all') {
      query = query.eq('gender', gender)
    }

    const { data } = await query.order('rank', { ascending: true })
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

    return new NextResponse(csv + '\n', {
      headers: {
        'Content-Type': 'text/csv',
        'Content-Disposition': `attachment; filename="leaderboard-${new Date().toISOString().slice(0, 10)}.csv"`,
      },
    })
  }

  let query = supabase.from('leaderboard_virtual').select('*').limit(500)
  if (event_id && event_id !== 'all') {
    query = query.eq('event_id', event_id)
  }
  if (gender && gender !== 'all') {
    query = query.eq('gender', gender)
  }

  const { data } = await query.order('rank', { ascending: true })

  const csv = rowsToCsv(
    ['Rank', 'Name', 'Total KM', 'Gender'],
    (data || []).map((row: Record<string, unknown>) => [row.rank, row.full_name, row.total_km, row.gender || ''])
  )

  return new NextResponse(csv + '\n', {
    headers: {
      'Content-Type': 'text/csv',
      'Content-Disposition': `attachment; filename="leaderboard-${new Date().toISOString().slice(0, 10)}.csv"`,
    },
  })
}
