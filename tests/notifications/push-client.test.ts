import { describe, it, expect, vi, afterEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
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
