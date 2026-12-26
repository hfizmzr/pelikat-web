import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

const { createClient } = vi.hoisted(() => ({
  createClient: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({ createClient }))

import { POST as leaderboardCsvPOST } from '@/app/api/leaderboard/csv/route'

const adminUser = {
  id: 'admin-1',
  email: 'admin@pelikat.com',
  app_metadata: { role: 'admin' },
}

function makeChain(result: unknown) {
  const chain: Record<string, unknown> = {}
  for (const method of ['select', 'eq', 'order', 'limit']) {
    chain[method] = vi.fn(() => chain)
  }
  chain.then = (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) =>
    Promise.resolve(result).then(resolve, reject)
  return chain
}

const mockSupabase = {
  auth: { getUser: vi.fn() },
  from: vi.fn(),
}

beforeEach(() => {
  vi.clearAllMocks()
  createClient.mockResolvedValue(mockSupabase)
  mockSupabase.auth.getUser.mockResolvedValue({ data: { user: adminUser }, error: null })
})

describe('Security: /api/leaderboard/csv', () => {
  it('returns 401 when unauthenticated', async () => {
    mockSupabase.auth.getUser.mockResolvedValueOnce({ data: { user: null }, error: null })
    const res = await leaderboardCsvPOST(
      new NextRequest('http://localhost/api/leaderboard/csv', {
        method: 'POST',
        body: JSON.stringify({ event_id: 'all', gender: 'all' }),
      })
    )
    expect(res.status).toBe(401)
  })

  it('exports filtered leaderboard rows with formula-safe CSV escaping', async () => {
    const queryChain = makeChain({
      data: [
        { rank: 1, full_name: '=CMD|\' /C calc\'!A0', total_km: 42.2, gender: 'M' },
        { rank: 2, full_name: 'Alice "Ace" Tan', total_km: 21.1, gender: '' },
        { rank: 3, full_name: '+SUM(A1)', total_km: 10, gender: 'F' },
      ],
    })
    mockSupabase.from.mockReturnValueOnce(queryChain)

    const res = await leaderboardCsvPOST(
      new NextRequest('http://localhost/api/leaderboard/csv', {
        method: 'POST',
        body: JSON.stringify({ event_id: 'evt-99', gender: 'M' }),
      })
    )

    expect(res.status).toBe(200)
    expect(res.headers.get('Content-Type')).toBe('text/csv')
    expect(res.headers.get('Content-Disposition')).toMatch(/^attachment; filename="leaderboard-\d{4}-\d{2}-\d{2}\.csv"$/)

    expect(queryChain.eq).toHaveBeenCalledWith('event_id', 'evt-99')
    expect(queryChain.eq).toHaveBeenCalledWith('gender', 'M')
    expect(queryChain.order).toHaveBeenCalledWith('rank', { ascending: true })

    const text = await res.text()
    expect(text).toBe(
      [
        '"Rank","Name","Total KM","Gender"',
        '"1","\'=CMD|\' /C calc\'!A0","42.2","M"',
        '"2","Alice ""Ace"" Tan","21.1",""',
        '"3","\'+SUM(A1)","10","F"',
        '',
      ].join('\n')
    )
  })

  it('omits event_id/gender filters when set to "all" and handles null data', async () => {
    const queryChain = makeChain({ data: null })
    mockSupabase.from.mockReturnValueOnce(queryChain)

    const res = await leaderboardCsvPOST(
      new NextRequest('http://localhost/api/leaderboard/csv', {
        method: 'POST',
        body: JSON.stringify({ event_id: 'all', gender: 'all' }),
      })
    )

    expect(res.status).toBe(200)
    expect(queryChain.eq).not.toHaveBeenCalled()
    expect(await res.text()).toBe('"Rank","Name","Total KM","Gender"\n')
  })

  it('exports physical leaderboard rows when event_type is "physical"', async () => {
    const queryChain = makeChain({
      data: [
        { rank: 1, bib_number: 'A001', full_name: 'Ahmad R.', finish_time_sec: 2535, category_name: '10K Open', gender: 'M' },
        { rank: 2, bib_number: 'A002', full_name: 'Siti N.', finish_time_sec: null, category_name: '10K Open', gender: 'F' },
      ],
    })
    mockSupabase.from.mockReturnValueOnce(queryChain)

    const res = await leaderboardCsvPOST(
      new NextRequest('http://localhost/api/leaderboard/csv', {
        method: 'POST',
        body: JSON.stringify({ event_id: 'evt-phys', gender: 'all', event_type: 'physical' }),
      })
    )

    expect(res.status).toBe(200)
    expect(mockSupabase.from).toHaveBeenCalledWith('leaderboard_physical')
    expect(await res.text()).toBe(
      [
        '"Rank","BIB","Name","Finish Time","Category","Gender"',
        '"1","A001","Ahmad R.","00:42:15","10K Open","M"',
        '"2","A002","Siti N.","","10K Open","F"',
        '',
      ].join('\n')
    )
  })
})
