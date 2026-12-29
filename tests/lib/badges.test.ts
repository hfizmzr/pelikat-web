import { describe, it, expect, vi, beforeEach } from 'vitest'

const { fetchDjangoApi, requireAuth } = vi.hoisted(() => ({
  fetchDjangoApi: vi.fn(),
  requireAuth: vi.fn(),
}))

vi.mock('@/lib/django', () => ({ fetchDjangoApi }))
vi.mock('@/lib/auth/requireUser', () => ({ requireAuth }))

import { evaluateBadges } from '@/lib/badges'
import { BADGE_DEFINITIONS, badgeText } from '@/lib/badges-registry'

beforeEach(() => {
  vi.clearAllMocks()
})

describe('evaluateBadges', () => {
  it('calls requireAuth and posts runner_id without event_id when omitted', async () => {
    requireAuth.mockResolvedValueOnce({ id: 'u-1' })
    fetchDjangoApi.mockResolvedValueOnce({ awarded: [] })

    const res = await evaluateBadges('runner-1')

    expect(requireAuth).toHaveBeenCalledTimes(1)
    expect(fetchDjangoApi).toHaveBeenCalledWith('/ai/badges/evaluate', {
      method: 'POST',
      body: JSON.stringify({ runner_id: 'runner-1' }),
    })
    expect(res).toEqual({ awarded: [] })
  })

  it('includes event_id when provided', async () => {
    requireAuth.mockResolvedValueOnce({ id: 'u-1' })
    const awarded = [{ badge_key: 'first_run', name: 'First Run', description: 'd', icon: '🏃' }]
    fetchDjangoApi.mockResolvedValueOnce({ awarded })

    const res = await evaluateBadges('runner-1', 'evt-9')

    expect(fetchDjangoApi).toHaveBeenCalledWith('/ai/badges/evaluate', {
      method: 'POST',
      body: JSON.stringify({ runner_id: 'runner-1', event_id: 'evt-9' }),
    })
    expect(res).toEqual({ awarded })
  })

  it('does not call Django API if requireAuth rejects', async () => {
    requireAuth.mockRejectedValueOnce(new Error('Unauthorized'))
    await expect(evaluateBadges('runner-1')).rejects.toThrow('Unauthorized')
    expect(fetchDjangoApi).not.toHaveBeenCalled()
  })
})

describe('BADGE_DEFINITIONS', () => {
  const EXPECTED_KEYS = [
    'first_run',
    '5k_distance',
    '10k_distance',
    '21k_distance',
    '42k_distance',
    '100k_distance',
    '5_runs',
    '10_runs',
    '25_runs',
    '50_runs',
    'streak_3',
    'streak_7',
    'streak_30',
  ]

  it('matches the 13 authoritative backend badge keys with valid metadata', () => {
    expect(Object.keys(BADGE_DEFINITIONS)).toEqual(EXPECTED_KEYS)
    for (const key of EXPECTED_KEYS) {
      const def = BADGE_DEFINITIONS[key]
      expect(def.badge_key).toBe(key)
      expect(def.name.length).toBeGreaterThan(0)
      expect(def.description.length).toBeGreaterThan(0)
      expect(def.icon.length).toBeGreaterThan(0)
      expect(def.color).toMatch(/^#[0-9a-f]{6}$/i)
      expect(def.lucideIcon).toBeDefined()
    }
  })
})

describe('badgeText', () => {
  it('uses the registry, then plain names for badges it does not know', () => {
    expect(badgeText('first_run').name).toBe('First Run')
    expect(badgeText('finisher_e_cert')).toMatchObject({ name: 'Finisher', description: 'Finished the race' })
    expect(badgeText('some_new_badge').name).toBe('some new badge')
  })
})
