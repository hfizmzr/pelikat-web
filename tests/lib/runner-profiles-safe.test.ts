import { describe, it, expect, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { getSafeRunnerProfiles } from '@/lib/runner-profiles-safe'

describe('getSafeRunnerProfiles', () => {
  it('returns empty Map without querying when ids are empty or nullish', async () => {
    const from = vi.fn()
    const supabase = { from } as unknown as SupabaseClient

    const result = await getSafeRunnerProfiles(supabase, [null, undefined, ''])
    expect(result.size).toBe(0)
    expect(from).not.toHaveBeenCalled()
  })

  it('deduplicates ids, queries runner_profiles_safe, and supports custom columns', async () => {
    const inMock = vi.fn(async () => ({
      data: [
        { id: 'r-1', full_name: 'Ali', gender: 'M', t_shirt_size: 'L' },
        { id: 'r-2', full_name: 'Bala', gender: 'M', t_shirt_size: 'M' },
      ],
    }))
    const selectMock = vi.fn(() => ({ in: inMock }))
    const from = vi.fn(() => ({ select: selectMock }))
    const supabase = { from } as unknown as SupabaseClient

    const map = await getSafeRunnerProfiles(supabase, ['r-1', 'r-1', null, 'r-2'], 'id, full_name')

    expect(from).toHaveBeenCalledWith('runner_profiles_safe')
    expect(selectMock).toHaveBeenCalledWith('id, full_name')
    expect(inMock).toHaveBeenCalledWith('id', ['r-1', 'r-2'])
    expect(map.get('r-1')?.full_name).toBe('Ali')
    expect(map.get('r-2')?.full_name).toBe('Bala')
  })

  it('chunks requests of more than 200 unique ids and ignores null chunk responses', async () => {
    const ids = Array.from({ length: 405 }, (_, i) => `r-${i}`)
    const inMock = vi
      .fn()
      .mockResolvedValueOnce({ data: [{ id: 'r-0', full_name: 'First', gender: null, t_shirt_size: null }] })
      .mockResolvedValueOnce({ data: null })
      .mockResolvedValueOnce({ data: [{ id: 'r-404', full_name: 'Last', gender: null, t_shirt_size: null }] })
    const selectMock = vi.fn(() => ({ in: inMock }))
    const from = vi.fn(() => ({ select: selectMock }))
    const supabase = { from } as unknown as SupabaseClient

    const map = await getSafeRunnerProfiles(supabase, ids)

    expect(inMock).toHaveBeenCalledTimes(3)
    expect(inMock.mock.calls[0][1]).toHaveLength(200)
    expect(inMock.mock.calls[1][1]).toHaveLength(200)
    expect(inMock.mock.calls[2][1]).toHaveLength(5)
    expect(map.size).toBe(2)
    expect(map.get('r-0')?.full_name).toBe('First')
    expect(map.get('r-404')?.full_name).toBe('Last')
  })
})
