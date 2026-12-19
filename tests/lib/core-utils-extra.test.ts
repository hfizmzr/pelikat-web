import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { SupabaseClient, User } from '@supabase/supabase-js'
import type { useRouter } from 'next/navigation'

const { fetchDjangoApi, requireAuth } = vi.hoisted(() => ({
  fetchDjangoApi: vi.fn(),
  requireAuth: vi.fn(),
}))

vi.mock('@/lib/django', () => ({ fetchDjangoApi }))
vi.mock('@/lib/auth/requireUser', () => ({ requireAuth }))

import { logAudit } from '@/lib/audit'
import { evaluateBadges } from '@/lib/badges'
import { BADGE_DEFINITIONS } from '@/lib/badges-registry'
import { redirectAfterLogin } from '@/lib/auth/redirectAfterLogin'
import { getSafeRunnerProfiles } from '@/lib/runner-profiles-safe'

beforeEach(() => {
  vi.clearAllMocks()
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('logAudit', () => {
  it('denormalizes actor full_name, email, and id into audit_log', async () => {
    const insert = vi.fn(async () => ({ error: null }))
    const supabase = {
      auth: {
        getUser: vi.fn(async () => ({
          data: {
            user: {
              id: 'u-1',
              email: 'admin@pelikat.com',
              user_metadata: { full_name: 'Maya Ling', name: 'Ignored' },
            },
          },
        })),
      },
      from: vi.fn(() => ({ insert })),
    } as unknown as SupabaseClient

    const result = await logAudit(supabase, 'event_approved', 'evt-1', { note: 'ok' })

    expect(result).toEqual({ error: null })
    expect(supabase.from).toHaveBeenCalledWith('audit_log')
    expect(insert).toHaveBeenCalledWith({
      actor_id: 'u-1',
      actor_email: 'admin@pelikat.com',
      actor_name: 'Maya Ling',
      action: 'event_approved',
      target_id: 'evt-1',
      metadata: { note: 'ok' },
    })
  })

  it('falls back to user_metadata.name and nulls optional fields', async () => {
    const insert = vi.fn(async () => ({ error: { message: 'insert denied' } }))
    const supabase = {
      auth: {
        getUser: vi.fn(async () => ({
          data: {
            user: {
              id: 'u-2',
              email: 'org@pelikat.com',
              user_metadata: { name: 'Org Name' },
            },
          },
        })),
      },
      from: vi.fn(() => ({ insert })),
    } as unknown as SupabaseClient

    const result = await logAudit(supabase, 'login')

    expect(result).toEqual({ error: { message: 'insert denied' } })
    expect(insert).toHaveBeenCalledWith({
      actor_id: 'u-2',
      actor_email: 'org@pelikat.com',
      actor_name: 'Org Name',
      action: 'login',
      target_id: null,
      metadata: null,
    })
  })

  it('stores null actor fields when no user is present', async () => {
    const insert = vi.fn(async () => ({ error: null }))
    const supabase = {
      auth: { getUser: vi.fn(async () => ({ data: { user: null } })) },
      from: vi.fn(() => ({ insert })),
    } as unknown as SupabaseClient

    await logAudit(supabase, 'system_event')
    expect(insert).toHaveBeenCalledWith({
      actor_id: null,
      actor_email: null,
      actor_name: null,
      action: 'system_event',
      target_id: null,
      metadata: null,
    })
  })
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

describe('redirectAfterLogin', () => {
  it.each([
    ['admin', '/admin'],
    ['organizer', '/organizer'],
    ['expired', '/organizer/account-inactive'],
    ['runner', '/runner'],
    [undefined, '/runner'],
  ])('redirects role %s to %s', async (role, expectedPath) => {
    const push = vi.fn()
    const user = { app_metadata: role ? { role } : {} } as unknown as User
    await redirectAfterLogin(user, { push } as unknown as ReturnType<typeof useRouter>)
    expect(push).toHaveBeenCalledWith(expectedPath)
  })

  it('ignores spoofed user_metadata.role and routes to /runner', async () => {
    const push = vi.fn()
    const user = {
      app_metadata: {},
      user_metadata: { role: 'admin' },
    } as unknown as User
    await redirectAfterLogin(user, { push } as unknown as ReturnType<typeof useRouter>)
    expect(push).toHaveBeenCalledWith('/runner')
  })
})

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

describe('notifications/push-client', () => {
  const SAMPLE_VAPID_KEY = Buffer.from('test-vapid-public-key-bytes').toString('base64url')

  async function loadPushClient(vapidKey: string) {
    vi.resetModules()
    vi.stubEnv('NEXT_PUBLIC_VAPID_PUBLIC_KEY', vapidKey)
    return await import('@/lib/notifications/push-client')
  }

  function stubBrowserPush(opts: {
    userAgent?: string
    maxTouchPoints?: number
    standalone?: boolean
    registration?: ServiceWorkerRegistration | undefined
    permission?: NotificationPermission
    withPushApis?: boolean
  }) {
    const withApis = opts.withPushApis ?? true
    Object.defineProperty(navigator, 'userAgent', {
      value: opts.userAgent ?? 'Mozilla/5.0 Chrome/120.0',
      configurable: true,
    })
    Object.defineProperty(navigator, 'maxTouchPoints', {
      value: opts.maxTouchPoints ?? 0,
      configurable: true,
    })
    Object.defineProperty(navigator, 'standalone', {
      value: opts.standalone ?? false,
      configurable: true,
    })
    Object.defineProperty(window, 'matchMedia', {
      value: vi.fn(() => ({ matches: opts.standalone ?? false })),
      configurable: true,
    })
    if (withApis) {
      Object.defineProperty(navigator, 'serviceWorker', {
        value: { getRegistration: vi.fn(async () => opts.registration) },
        configurable: true,
      })
      Object.defineProperty(window, 'PushManager', {
        value: function PushManager() {},
        configurable: true,
      })
      Object.defineProperty(window, 'Notification', {
        value: { requestPermission: vi.fn(async () => opts.permission ?? 'granted') },
        configurable: true,
      })
    } else {
      delete (navigator as unknown as Record<string, unknown>).serviceWorker
      delete (window as unknown as Record<string, unknown>).PushManager
      delete (window as unknown as Record<string, unknown>).Notification
    }
  }

  it('reports not-configured when NEXT_PUBLIC_VAPID_PUBLIC_KEY is unset', async () => {
    const mod = await loadPushClient('')
    expect(mod.getPushSupport()).toBe('not-configured')
  })

  it('reports supported, ios-needs-install, and unsupported accurately', async () => {
    const mod = await loadPushClient(SAMPLE_VAPID_KEY)

    stubBrowserPush({ withPushApis: true })
    expect(mod.getPushSupport()).toBe('supported')

    stubBrowserPush({ userAgent: 'iPhone OS 17_0', standalone: false, withPushApis: true })
    expect(mod.getPushSupport()).toBe('ios-needs-install')

    stubBrowserPush({ userAgent: 'Macintosh', maxTouchPoints: 5, standalone: true, withPushApis: true })
    expect(mod.getPushSupport()).toBe('supported')

    stubBrowserPush({ withPushApis: false })
    expect(mod.getPushSupport()).toBe('unsupported')
  })

  it('getActiveRegistration returns null without active SW or serviceWorker API', async () => {
    const mod = await loadPushClient(SAMPLE_VAPID_KEY)

    stubBrowserPush({ withPushApis: false })
    expect(await mod.getActiveRegistration()).toBeNull()

    stubBrowserPush({ registration: {} as ServiceWorkerRegistration })
    expect(await mod.getActiveRegistration()).toBeNull()
  })

  it('enablePush throws when SW is inactive or permission denied', async () => {
    const mod = await loadPushClient(SAMPLE_VAPID_KEY)
    const supabase = { rpc: vi.fn() } as unknown as SupabaseClient

    stubBrowserPush({ registration: undefined })
    await expect(mod.enablePush(supabase)).rejects.toThrow(/service worker is not active/i)

    const activeReg = {
      active: {},
      pushManager: { getSubscription: vi.fn(), subscribe: vi.fn() },
    } as unknown as ServiceWorkerRegistration
    stubBrowserPush({ registration: activeReg, permission: 'denied' })
    await expect(mod.enablePush(supabase)).rejects.toThrow(/blocked/i)

    stubBrowserPush({ registration: activeReg, permission: 'default' })
    await expect(mod.enablePush(supabase)).rejects.toThrow(/not granted/i)
  })

  it('enablePush subscribes and saves subscription via RPC', async () => {
    const mod = await loadPushClient(SAMPLE_VAPID_KEY)
    const fakeSub = {
      endpoint: 'https://push.example/sub-1',
      toJSON: () => ({ keys: { p256dh: 'pk', auth: 'ak' } }),
      unsubscribe: vi.fn(async () => true),
    }
    const subscribe = vi.fn(async () => fakeSub)
    const activeReg = {
      active: {},
      pushManager: { getSubscription: vi.fn(async () => null), subscribe },
    } as unknown as ServiceWorkerRegistration
    stubBrowserPush({ registration: activeReg, permission: 'granted' })

    const rpc = vi.fn(async () => ({ error: null }))
    await mod.enablePush({ rpc } as unknown as SupabaseClient)

    expect(subscribe).toHaveBeenCalledWith(
      expect.objectContaining({
        userVisibleOnly: true,
        applicationServerKey: expect.any(Uint8Array),
      })
    )
    expect(rpc).toHaveBeenCalledWith('save_push_subscription', {
      p_endpoint: 'https://push.example/sub-1',
      p_p256dh: 'pk',
      p_auth: 'ak',
      p_user_agent: navigator.userAgent,
    })
  })

  it('enablePush unsubscribes and throws if save_push_subscription RPC fails', async () => {
    const mod = await loadPushClient(SAMPLE_VAPID_KEY)
    const unsubscribe = vi.fn(async () => true)
    const fakeSub = {
      endpoint: 'https://push.example/sub-2',
      toJSON: () => ({ keys: { p256dh: 'pk', auth: 'ak' } }),
      unsubscribe,
    }
    const activeReg = {
      active: {},
      pushManager: { getSubscription: vi.fn(async () => fakeSub), subscribe: vi.fn() },
    } as unknown as ServiceWorkerRegistration
    stubBrowserPush({ registration: activeReg, permission: 'granted' })

    const rpc = vi.fn(async () => ({ error: { message: 'rpc failed' } }))
    await expect(mod.enablePush({ rpc } as unknown as SupabaseClient)).rejects.toThrow('rpc failed')
    expect(unsubscribe).toHaveBeenCalledTimes(1)
  })

  it('disablePush no-ops without subscription, deletes and unsubscribes when present', async () => {
    const mod = await loadPushClient(SAMPLE_VAPID_KEY)
    const rpc = vi.fn(async () => ({ error: null }))

    stubBrowserPush({
      registration: {
        active: {},
        pushManager: { getSubscription: vi.fn(async () => null) },
      } as unknown as ServiceWorkerRegistration,
    })
    await mod.disablePush({ rpc } as unknown as SupabaseClient)
    expect(rpc).not.toHaveBeenCalled()

    const unsubscribe = vi.fn(async () => true)
    const fakeSub = { endpoint: 'https://push.example/sub-3', unsubscribe }
    stubBrowserPush({
      registration: {
        active: {},
        pushManager: { getSubscription: vi.fn(async () => fakeSub) },
      } as unknown as ServiceWorkerRegistration,
    })
    await mod.disablePush({ rpc } as unknown as SupabaseClient)
    expect(rpc).toHaveBeenCalledWith('delete_push_subscription', {
      p_endpoint: 'https://push.example/sub-3',
    })
    expect(unsubscribe).toHaveBeenCalledTimes(1)
  })

  it('disablePush throws without unsubscribing when RPC fails', async () => {
    const mod = await loadPushClient(SAMPLE_VAPID_KEY)
    const unsubscribe = vi.fn(async () => true)
    const fakeSub = { endpoint: 'https://push.example/sub-4', unsubscribe }
    stubBrowserPush({
      registration: {
        active: {},
        pushManager: { getSubscription: vi.fn(async () => fakeSub) },
      } as unknown as ServiceWorkerRegistration,
    })
    const rpc = vi.fn(async () => ({ error: { message: 'delete failed' } }))
    await expect(mod.disablePush({ rpc } as unknown as SupabaseClient)).rejects.toThrow('delete failed')
    expect(unsubscribe).not.toHaveBeenCalled()
  })
})
