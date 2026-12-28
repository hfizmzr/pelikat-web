import { beforeEach, describe, expect, it, vi } from 'vitest'

const { requireAuth, revalidatePath } = vi.hoisted(() => ({
  requireAuth: vi.fn(),
  revalidatePath: vi.fn(),
}))

vi.mock('@/lib/auth/requireUser', () => ({ requireAuth }))
vi.mock('next/cache', () => ({ revalidatePath }))

import {
  clearPhysicalLeaderboard,
  deletePhysicalLeaderboardEntry,
  importPhysicalLeaderboardResults,
} from '@/lib/actions/physical-leaderboard'

import { leaderboardVersion } from '@/lib/physical-leaderboard-version'

const EVENT_ID = '11111111-1111-4111-8111-111111111111'
const RESULT_ID = '22222222-2222-4222-8222-222222222222'
const ORG_ID = '33333333-3333-4333-8333-333333333333'

function makeQueryChain(result: unknown) {
  const chain: Record<string, unknown> = {}
  for (const m of ['select', 'delete', 'eq', 'order', 'range']) {
    chain[m] = vi.fn(() => chain)
  }
  chain.maybeSingle = vi.fn(() => Promise.resolve(result))
  chain.then = (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) =>
    Promise.resolve(result).then(resolve, reject)
  return chain
}

const mockSupabase = {
  from: vi.fn(),
  rpc: vi.fn(),
}

beforeEach(() => {
  vi.clearAllMocks()
  requireAuth.mockResolvedValue({
    supabase: mockSupabase,
    user: { id: 'user-1', app_metadata: { role: 'organizer', organizer_id: ORG_ID } },
  })
})

describe('Security: physical-leaderboard server actions', () => {
  it('rejects imports for virtual run events', async () => {
    mockSupabase.from.mockReturnValueOnce(
      makeQueryChain({ data: { id: EVENT_ID, organizer_id: ORG_ID, event_type: 'virtual' }, error: null })
    )

    const res = await importPhysicalLeaderboardResults(EVENT_ID, {
      mode: 'replace',
      seenVersion: leaderboardVersion([]),
      rows: [
        {
          rank: 1,
          bib_number: 'A001',
          runner_name: 'Alice',
          gender: 'F',
          finish_time_sec: 2400,
          distance_km: 10,
          registration_id: null,
          runner_id: null,
          category_id: null,
          category_name: null,
        },
      ],
    })

    expect(res.ok).toBe(false)
    if (!res.ok) expect(res.error).toMatch(/physical run events/i)
    expect(mockSupabase.rpc).not.toHaveBeenCalled()
  })

  it('rejects unauthorized organizers who do not own the event', async () => {
    mockSupabase.from.mockReturnValueOnce(
      makeQueryChain({ data: { id: EVENT_ID, organizer_id: 'other-org', event_type: 'physical' }, error: null })
    )

    const res = await clearPhysicalLeaderboard(EVENT_ID)
    expect(res.ok).toBe(false)
    if (!res.ok) expect(res.error).toMatch(/not authorized/i)
    expect(mockSupabase.rpc).not.toHaveBeenCalled()
  })

  it('allows owning organizer to save sanitized rows via RPC and revalidates paths', async () => {
    mockSupabase.from.mockReturnValueOnce(
      makeQueryChain({ data: { id: EVENT_ID, organizer_id: ORG_ID, event_type: 'physical' }, error: null })
    )
    mockSupabase.from.mockReturnValueOnce(makeQueryChain({ data: [], error: null }))
    mockSupabase.rpc.mockResolvedValueOnce({ data: 1, error: null })

    const res = await importPhysicalLeaderboardResults(EVENT_ID, {
      mode: 'replace',
      seenVersion: leaderboardVersion([]),
      rows: [
        {
          rank: 1,
          bib_number: ' A001 ',
          runner_name: ' Ahmad Razak ',
          gender: 'M',
          finish_time_sec: 2535,
          distance_km: 10,
          registration_id: 'not-a-uuid',
          runner_id: null,
          category_id: null,
          category_name: ' 10K Open ',
        },
      ],
    })

    expect(res).toEqual({ ok: true, count: 1 })
    expect(mockSupabase.rpc).toHaveBeenCalledWith('replace_physical_race_results', {
      p_event_id: EVENT_ID,
      p_mode: 'replace',
      p_rows: [
        {
          rank: 1,
          bib_number: 'A001',
          runner_name: 'Ahmad Razak',
          gender: 'M',
          finish_time_sec: 2535,
          distance_km: 10,
          registration_id: null,
          category_id: null,
          category_name: '10K Open',
        },
      ],
    })
    expect(revalidatePath).toHaveBeenCalledWith(`/organizer/events/${EVENT_ID}/leaderboard`)
    expect(revalidatePath).toHaveBeenCalledWith('/runner/leaderboard')
  })

  describe('when someone else saved results after the page was opened', () => {
    const row = {
      rank: 1, bib_number: 'a001', runner_name: 'Alice', gender: null, finish_time_sec: null,
      distance_km: null, registration_id: null, runner_id: null, category_id: null, category_name: null,
    }
    const withSaved = (saved: unknown[]) =>
      mockSupabase.from
        .mockReturnValueOnce(
          makeQueryChain({ data: { id: EVENT_ID, organizer_id: ORG_ID, event_type: 'physical' }, error: null })
        )
        .mockReturnValueOnce(makeQueryChain({ data: saved, error: null }))

    it('refuses to replace results the organizer has not seen', async () => {
      withSaved([{ id: RESULT_ID, bib_number: 'A001' }])
      const res = await importPhysicalLeaderboardResults(EVENT_ID, {
        mode: 'replace', rows: [row], seenVersion: leaderboardVersion([]),
      })
      expect(res).toMatchObject({ ok: false, stale: true })
      expect(mockSupabase.rpc).not.toHaveBeenCalled()
    })

    it('replaces the results the organizer did see', async () => {
      withSaved([{ id: RESULT_ID, bib_number: 'A001' }])
      mockSupabase.rpc.mockResolvedValueOnce({ data: 1, error: null })
      const res = await importPhysicalLeaderboardResults(EVENT_ID, {
        mode: 'replace', rows: [row], seenVersion: leaderboardVersion([{ id: RESULT_ID }]),
      })
      expect(res).toEqual({ ok: true, count: 1 })
    })

    it('refuses to add with ranks worked out from an old list', async () => {
      withSaved([{ id: RESULT_ID, bib_number: 'A009' }])
      const res = await importPhysicalLeaderboardResults(EVENT_ID, {
        mode: 'append', rows: [row], seenVersion: leaderboardVersion([]),
      })
      expect(res).toMatchObject({ ok: false, stale: true })
      expect(mockSupabase.rpc).not.toHaveBeenCalled()
    })

    it('refuses to add a BIB that is already saved', async () => {
      withSaved([{ id: RESULT_ID, bib_number: 'A001' }])
      const res = await importPhysicalLeaderboardResults(EVENT_ID, {
        mode: 'append', rows: [row], seenVersion: leaderboardVersion([{ id: RESULT_ID }]),
      })
      expect(res).toMatchObject({ ok: false, error: expect.stringContaining('BIB a001 is already') })
      expect(mockSupabase.rpc).not.toHaveBeenCalled()
    })
  })

  it('allows admin to delete a single entry scoped to event_id', async () => {
    requireAuth.mockResolvedValueOnce({
      supabase: mockSupabase,
      user: { id: 'admin-1', app_metadata: { role: 'admin' } },
    })
    const eventChain = makeQueryChain({
      data: { id: EVENT_ID, organizer_id: 'other-org', event_type: 'physical' },
      error: null,
    })
    const deleteChain = makeQueryChain({ error: null })
    mockSupabase.from.mockReturnValueOnce(eventChain).mockReturnValueOnce(deleteChain)

    const res = await deletePhysicalLeaderboardEntry(EVENT_ID, RESULT_ID)
    expect(res).toEqual({ ok: true })
    expect(deleteChain.delete).toHaveBeenCalled()
    expect(deleteChain.eq).toHaveBeenCalledWith('id', RESULT_ID)
    expect(deleteChain.eq).toHaveBeenCalledWith('event_id', EVENT_ID)
  })
})
