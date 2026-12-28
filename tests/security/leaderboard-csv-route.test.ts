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
  for (const method of ['select', 'eq', 'in', 'order', 'limit', 'range']) {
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
        { rank: 1, bib_number: 'A001', full_name: 'Ahmad R.', finish_time_sec: 2535, total_km: 10, category_name: '10K Open', gender: 'M' },
        { rank: 2, bib_number: 'A002', full_name: 'Siti N.', finish_time_sec: null, total_km: 5, category_name: '10K Open', gender: 'F' },
      ],
    })
    mockSupabase.from.mockReturnValueOnce(queryChain)

    const res = await leaderboardCsvPOST(
      new NextRequest('http://localhost/api/leaderboard/csv', {
        method: 'POST',
        body: JSON.stringify({ event_id: 'evt-phys', gender: 'male', event_type: 'physical' }),
      })
    )

    expect(res.status).toBe(200)
    expect(mockSupabase.from).toHaveBeenCalledWith('leaderboard_physical')
    expect(queryChain.eq).toHaveBeenCalledWith('gender', 'M')
    expect(await res.text()).toBe(
      [
        '"Rank","BIB","Name","Finish Time","Distance KM","Category","Gender"',
        '"1","A001","Ahmad R.","00:42:15","10","10K Open","M"',
        '"2","A002","Siti N.","","5","10K Open","F"',
        '',
      ].join('\n')
    )
  })

  it('paginates physical exports beyond 1,000 rows', async () => {
    const page1 = Array.from({ length: 1000 }, (_, i) => ({
      rank: i + 1,
      bib_number: `B${i + 1}`,
      full_name: `Runner ${i + 1}`,
      finish_time_sec: 3000 + i,
      total_km: 10,
      category_name: '10K',
      gender: 'M',
    }))
    const page2 = [{
      rank: 1001,
      bib_number: 'B1001',
      full_name: 'Runner 1001',
      finish_time_sec: 4000,
      total_km: 10,
      category_name: '10K',
      gender: 'F',
    }]
    const chain1 = makeChain({ data: page1, error: null })
    const chain2 = makeChain({ data: page2, error: null })
    mockSupabase.from.mockReturnValueOnce(chain1).mockReturnValueOnce(chain2)

    const res = await leaderboardCsvPOST(
      new NextRequest('http://localhost/api/leaderboard/csv', {
        method: 'POST',
        body: JSON.stringify({ event_id: 'evt-big', event_type: 'physical' }),
      })
    )

    expect(res.status).toBe(200)
    expect(chain1.range).toHaveBeenCalledWith(0, 999)
    expect(chain2.range).toHaveBeenCalledWith(1000, 1999)
    const lines = (await res.text()).trim().split('\n')
    expect(lines).toHaveLength(1002)
  })

  it('applies category_id filter and returns 500 on physical export query error', async () => {
    const queryChain = makeChain({ data: null, error: { message: 'boom' } })
    mockSupabase.from.mockReturnValueOnce(queryChain)

    const res = await leaderboardCsvPOST(
      new NextRequest('http://localhost/api/leaderboard/csv', {
        method: 'POST',
        body: JSON.stringify({ event_id: 'evt-phys', category_id: 'cat-10k', event_type: 'physical' }),
      })
    )

    expect(queryChain.eq).toHaveBeenCalledWith('category_id', 'cat-10k')
    expect(res.status).toBe(500)
  })

  it('exports both physical and virtual rows when event_type is "all" including distance-only physical results', async () => {
    const physicalChain = makeChain({
      data: [
        { rank: 1, bib_number: 'A001', full_name: 'Ahmad R.', finish_time_sec: 2535, total_km: null, category_name: '10K Open', gender: 'M' },
        { rank: 2, bib_number: 'A002', full_name: 'Alice T.', finish_time_sec: null, total_km: 10, category_name: '10K Open', gender: 'F' },
      ],
      error: null,
    })
    const eventsChain = makeChain({
      data: [{ id: 'evt-virt' }],
      error: null,
    })
    const virtualChain = makeChain({
      data: [{ rank: 1, full_name: 'Siti N.', total_km: 42.2, category_name: 'Virtual', gender: 'F' }],
      error: null,
    })
    mockSupabase.from
      .mockReturnValueOnce(physicalChain)
      .mockReturnValueOnce(eventsChain)
      .mockReturnValueOnce(virtualChain)

    const res = await leaderboardCsvPOST(
      new NextRequest('http://localhost/api/leaderboard/csv', {
        method: 'POST',
        body: JSON.stringify({ event_id: 'all', gender: 'all', event_type: 'all' }),
      })
    )

    expect(res.status).toBe(200)
    expect(virtualChain.in).toHaveBeenCalledWith('event_id', ['evt-virt'])
    expect(await res.text()).toBe(
      [
        '"Rank","BIB","Name","Result","Category","Gender"',
        '"1","A001","Ahmad R.","00:42:15","10K Open","M"',
        '"2","A002","Alice T.","10 km","10K Open","F"',
        '"1","","Siti N.","42.2 km","Virtual","F"',
        '',
      ].join('\n')
    )
  })

  it('numbers a category export from 1, like the screen', async () => {
    mockSupabase.from.mockReturnValueOnce(
      makeChain({
        data: [
          { event_id: 'evt-1', rank: 4, full_name: 'A', finish_time_sec: 1485 },
          { event_id: 'evt-1', rank: 5, full_name: 'B', finish_time_sec: 1612 },
        ],
      })
    )
    const res = await leaderboardCsvPOST(
      new NextRequest('http://localhost/api/leaderboard/csv', {
        method: 'POST',
        body: JSON.stringify({ event_id: 'evt-1', category_id: 'cat-1', event_type: 'physical' }),
      })
    )
    const rows = (await res.text()).trim().split('\n').slice(1)
    expect(rows.map((r) => r.split(',')[0])).toEqual(['"1"', '"2"'])
  })
})
