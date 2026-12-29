// @vitest-environment node
// Covers: Track 5 (migration 100) — HD download gate (NFR07), photo checkout
// routing through Django (photo_unlock), credits, owner checks on the
// photo pipeline trigger (FR-77).

import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  user: null as Record<string, unknown> | null,
  rpc: {} as Record<string, { data: unknown; error: { message: string; code?: string } | null }>,
  rpcCalls: [] as { client: 'session' | 'admin'; name: string; args: Record<string, unknown> }[],
  rows: {} as Record<string, unknown>,
  signCalls: [] as { bucket: string; path: string; seconds: number; options: unknown }[],
  signResult: { data: { signedUrl: 'https://storage.test/signed' }, error: null } as {
    data: { signedUrl: string } | null
    error: { message: string } | null
  },
  django: [] as { endpoint: string; body: Record<string, unknown> | null }[],
  djangoImpl: null as null | ((endpoint: string) => unknown),
}))

vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({
  redirect: vi.fn(() => {
    throw new Error('redirect')
  }),
}))

function makeClient(client: 'session' | 'admin') {
  return {
    auth: { getUser: async () => ({ data: { user: client === 'session' ? h.user : null }, error: null }) },
    rpc: async (name: string, args: Record<string, unknown>) => {
      h.rpcCalls.push({ client, name, args })
      return h.rpc[name] ?? { data: null, error: { message: `unexpected rpc ${name}` } }
    },
    from: (table: string) => {
      const b: Record<string, unknown> = {
        select: () => b,
        eq: () => b,
        single: async () => ({ data: h.rows[table] ?? null, error: null }),
        maybeSingle: async () => ({ data: h.rows[table] ?? null, error: null }),
      }
      return b
    },
    storage: {
      from: (bucket: string) => ({
        createSignedUrl: async (path: string, seconds: number, options: unknown) => {
          h.signCalls.push({ bucket, path, seconds, options })
          return h.signResult
        },
      }),
    },
  }
}

vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn(async () => makeClient('session')) }))
vi.mock('@/lib/supabase/service-role', () => ({ supabaseAdmin: makeClient('admin') }))
vi.mock('@/lib/django', () => {
  class DjangoApiError extends Error {
    status: number
    constructor(message: string, _errors?: unknown, status?: number) {
      super(message)
      this.status = status ?? 0
    }
  }
  return {
    DjangoApiError,
    fetchDjangoApi: vi.fn(async (endpoint: string, init?: RequestInit) => {
      h.django.push({ endpoint, body: init?.body ? JSON.parse(init.body as string) : null })
      if (h.djangoImpl) return h.djangoImpl(endpoint)
      return { checkout_url: 'https://hitpay.test/pay' }
    }),
    getDjangoConfig: () => ({ djangoUrl: 'http://django', internalApiKey: 'k' }),
  }
})

const hd = await import('@/app/api/photos/[photoId]/hd/route')
const actions = await import('@/components/events/photo-actions')
const django = await import('@/lib/django')

const PHOTO = '11111111-1111-4111-8111-111111111111'
const EVENT = '22222222-2222-4222-8222-222222222222'
const PURCHASE = '33333333-3333-4333-8333-333333333333'
const BUNDLE = '44444444-4444-4444-8444-444444444444'
const runner = { id: 'runner-user', email: 'r@pelikat.my', app_metadata: {} }

beforeEach(() => {
  h.user = runner
  h.rpc = {}
  h.rpcCalls = []
  h.rows = { runner_profiles: { id: 'runner-1', full_name: 'Aina' } }
  h.signCalls = []
  h.signResult = { data: { signedUrl: 'https://storage.test/signed' }, error: null }
  h.django = []
  h.djangoImpl = null
})

describe('GET /api/photos/:photoId/hd', () => {
  const get = (photoId = PHOTO) => hd.GET(new Request('http://app.test/x'), { params: Promise.resolve({ photoId }) })

  it('checks the unlock as the runner, then redirects to a 60-second signed download', async () => {
    h.rpc.photo_hd_download_path = { data: 'org-user/ev/b1/3-finish.JPG', error: null }
    const res = await get()
    expect(res.status).toBe(302)
    expect(res.headers.get('location')).toBe('https://storage.test/signed')
    expect(res.headers.get('cache-control')).toContain('no-store')
    expect(h.rpcCalls).toEqual([{ client: 'session', name: 'photo_hd_download_path', args: { p_photo_id: PHOTO } }])
    expect(h.signCalls).toEqual([
      { bucket: 'race-photos', path: 'org-user/ev/b1/3-finish.JPG', seconds: 60, options: { download: 'pelikat-hd-11111111.jpg' } },
    ])
  })

  it('never signs when the photo is not unlocked', async () => {
    h.rpc.photo_hd_download_path = { data: null, error: { message: "This photo isn't unlocked", code: '42501' } }
    expect((await get()).status).toBe(403)
    expect(h.signCalls).toHaveLength(0)
  })

  it('410s when the original is gone and 404s for junk ids', async () => {
    h.rpc.photo_hd_download_path = { data: null, error: { message: "The HD original isn't available", code: '22023' } }
    expect((await get()).status).toBe(410)
    expect((await get('../etc/passwd')).status).toBe(404)
    expect(h.signCalls).toHaveLength(0)
  })

  it('401s without a session', async () => {
    h.user = null
    expect((await get()).status).toBe(401)
    expect(h.rpcCalls).toHaveLength(0)
  })

  it('502s when storage cannot sign', async () => {
    h.rpc.photo_hd_download_path = { data: 'a/b.jpg', error: null }
    h.signResult = { data: null, error: { message: 'boom' } }
    expect((await get()).status).toBe(502)
  })
})

describe('createPhotoCheckout', () => {
  it('creates the purchase, then a photo_unlock payment request returning to the gallery', async () => {
    h.rpc.photo_create_purchase = {
      data: [{ id: PURCHASE, purchase_number: 'PP-000012', amount: '20.00', expires_at: '2026-12-14T10:30:00Z' }],
      error: null,
    }
    const result = await actions.createPhotoCheckout({ eventId: EVENT, seller: 'organizer', bundleId: BUNDLE, photoIds: [PHOTO] })
    expect(result).toEqual({ ok: true, data: { purchaseId: PURCHASE, checkoutUrl: 'https://hitpay.test/pay' } })
    expect(h.rpcCalls[0]).toMatchObject({
      client: 'session',
      name: 'photo_create_purchase',
      args: { p_event_id: EVENT, p_seller: 'organizer', p_bundle_id: BUNDLE, p_photo_ids: [PHOTO] },
    })
    expect(h.django[0].endpoint).toBe('/payments/create')
    expect(h.django[0].body).toMatchObject({
      order_type: 'photo_unlock',
      photo_purchase_id: PURCHASE,
      runner_id: 'runner-1',
      amount: 20,
      purpose: 'Pelikat HD photos PP-000012',
    })
    expect(h.django[0].body).not.toHaveProperty('organizer_id')
    expect(String(h.django[0].body?.redirect_url)).toMatch(new RegExp(`/runner/events/${EVENT}/gallery\\?purchase=${PURCHASE}$`))
  })

  it('surfaces RPC refusals without calling Django', async () => {
    h.rpc.photo_create_purchase = { data: null, error: { message: "Photos from a third party can't be unlocked" } }
    const result = await actions.createPhotoCheckout({ eventId: EVENT, seller: 'organizer', bundleId: null, photoIds: [PHOTO] })
    expect(result).toEqual({ ok: false, error: "Photos from a third party can't be unlocked" })
    expect(h.django).toHaveLength(0)
  })

  it('rejects malformed input before any call', async () => {
    const bad = await actions.createPhotoCheckout({ eventId: EVENT, seller: 'friends' as never, bundleId: null, photoIds: [] })
    const badIds = await actions.createPhotoCheckout({ eventId: EVENT, seller: 'pelikat', bundleId: null, photoIds: ['x'] })
    expect(bad.ok).toBe(false)
    expect(badIds.ok).toBe(false)
    expect(h.rpcCalls).toHaveLength(0)
  })

  it('maps an expired checkout (422) to a retry message', async () => {
    h.rpc.photo_create_purchase = { data: [{ id: PURCHASE, purchase_number: 'PP-1', amount: 5 }], error: null }
    h.djangoImpl = () => {
      throw new django.DjangoApiError('expired', null, 422)
    }
    const result = await actions.createPhotoCheckout({ eventId: EVENT, seller: 'pelikat', bundleId: null, photoIds: [PHOTO] })
    expect(result).toEqual({ ok: false, error: 'This checkout has expired. Please start again.' })
  })
})

describe('purchase status, resume, cancel and credits', () => {
  it('asks Django to reconcile a pending purchase, then rereads it', async () => {
    let reads = 0
    h.rows = {}
    Object.defineProperty(h.rows, 'photo_purchases', { get: () => ({ status: reads++ === 0 ? 'pending' : 'paid' }) })
    expect(await actions.getPhotoPurchaseStatus(PURCHASE)).toBe('paid')
    expect(h.django[0].endpoint).toBe(`/payments/status?reference_number=${PURCHASE}`)
  })

  it('skips Django once the purchase is paid, and reconciles cancelled purchases', async () => {
    h.rows.photo_purchases = { status: 'paid' }
    expect(await actions.getPhotoPurchaseStatus(PURCHASE)).toBe('paid')
    expect(h.django).toHaveLength(0)

    h.rows.photo_purchases = { status: 'cancelled' }
    expect(await actions.getPhotoPurchaseStatus(PURCHASE)).toBe('cancelled')
    expect(h.django).toHaveLength(1)
    expect(await actions.getPhotoPurchaseStatus('nope')).toBe('unknown')
  })

  it('stays pending when Django has no payment yet, and keeps cancelled provisional on transient errors', async () => {
    h.rows.photo_purchases = { status: 'pending' }
    h.djangoImpl = () => {
      throw new django.DjangoApiError('Payment not found', null, 404)
    }
    expect(await actions.getPhotoPurchaseStatus(PURCHASE)).toBe('pending')

    h.rows.photo_purchases = { status: 'cancelled' }
    h.djangoImpl = () => {
      throw new django.DjangoApiError('Gateway unavailable', null, 502)
    }
    expect(await actions.getPhotoPurchaseStatus(PURCHASE)).toBe('pending')

    h.djangoImpl = () => {
      throw new django.DjangoApiError('Payment not found', null, 404)
    }
    expect(await actions.getPhotoPurchaseStatus(PURCHASE)).toBe('cancelled')
  })

  it('resumes only pending purchases', async () => {
    h.rows.photo_purchases = { id: PURCHASE, event_id: EVENT, purchase_number: 'PP-2', amount: 10, status: 'paid' }
    expect((await actions.resumePhotoCheckout(PURCHASE)).ok).toBe(false)
    h.rows.photo_purchases = { id: PURCHASE, event_id: EVENT, purchase_number: 'PP-2', amount: 10, status: 'pending' }
    expect(await actions.resumePhotoCheckout(PURCHASE)).toEqual({ ok: true, data: { checkoutUrl: 'https://hitpay.test/pay' } })
    expect(h.django[0].body).toMatchObject({ photo_purchase_id: PURCHASE, order_type: 'photo_unlock' })
  })

  it('cancels through the RPC and best-effort POST /payments/cancel', async () => {
    h.rpc.photo_cancel_purchase = { data: false, error: null }
    expect((await actions.cancelPhotoPurchase(PURCHASE, EVENT)).ok).toBe(false)
    expect(h.django).toHaveLength(0)

    h.rpc.photo_cancel_purchase = { data: true, error: null }
    expect((await actions.cancelPhotoPurchase(PURCHASE, EVENT)).ok).toBe(true)
    expect(h.django[0]).toMatchObject({
      endpoint: '/payments/cancel',
      body: { order_type: 'photo_unlock', target_id: PURCHASE },
    })

    h.djangoImpl = () => {
      throw new Error('django unreachable')
    }
    expect((await actions.cancelPhotoPurchase(PURCHASE, EVENT)).ok).toBe(true)
  })

  it('redeems credits and reports what is left', async () => {
    h.rpc.photo_redeem_credits = { data: 2, error: null }
    expect(await actions.redeemPhotoCredits(PURCHASE, EVENT, [PHOTO])).toEqual({ ok: true, data: { remaining: 2 } })
    expect(h.rpcCalls.at(-1)).toMatchObject({ name: 'photo_redeem_credits', args: { p_purchase_id: PURCHASE, p_photo_ids: [PHOTO] } })
    expect((await actions.redeemPhotoCredits(PURCHASE, EVENT, [])).ok).toBe(false)
  })
})

describe('savePhotoPricing', () => {
  it('passes the payload to photo_save_pricing and returns its error', async () => {
    h.rpc.photo_save_pricing = { data: null, error: { message: 'Only Pelikat admins can price Pelikat photos' } }
    const payload = { single_price: 5, bundles: [{ name: '5 photos', photo_count: 5, price: 20, is_active: true }] }
    expect(await actions.savePhotoPricing(EVENT, 'pelikat', payload)).toEqual({
      ok: false,
      error: 'Only Pelikat admins can price Pelikat photos',
    })
    expect(h.rpcCalls[0].args).toEqual({ p_event_id: EVENT, p_seller: 'pelikat', p_single_price: 5, p_bundles: payload.bundles })
  })
})
