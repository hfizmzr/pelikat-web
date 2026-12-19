// Covers: NFR01 (bounded Django API timeout / response resilience)

import { describe, it, expect, vi, afterEach } from 'vitest'

// Exercises the REAL fetchDjangoApi (no @/lib/django mock): the hang
// scenario is that Django accepts the request but never responds, so the
// AbortSignal.timeout bound must abort the fetch instead of letting it
// dangle until the platform timeout. The spy hands back a manually
// fired abort so the test doesn't wait out the real 15s.
vi.mock('@/lib/auth/requireUser', () => ({
  requireAuth: async () => ({
    supabase: {
      rpc: vi.fn().mockResolvedValue({
        data: [{ checkout_id: 'chk-1', checkout_number: 'PC-000001', total_amount: 25, order_count: 1 }],
        error: null,
      }),
      from: () => ({
        select: () => ({
          eq: () => ({
            single: async () => ({ data: { id: 'p-1', full_name: 'Run Runner' }, error: null }),
            maybeSingle: async () => ({ data: null, error: null }),
          }),
        }),
      }),
    },
    user: { id: 'u-1', email: 'runner@pelikat.test' },
  }),
}))

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))

process.env.DJANGO_URL = 'https://django.pelikat.test'
process.env.INTERNAL_API_KEY = 'test-key'

import { DjangoApiError, getDjangoConfig } from '@/lib/django'
import { startMerchCheckout } from '@/components/merch/store-actions'

describe('fetchDjangoApi bounded timeout', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('hanging Django POST /payments/create aborts and startMerchCheckout surfaces the reserved checkoutId', async () => {
    let fireTimeout!: () => void
    const timeoutSpy = vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => {
      const controller = new AbortController()
      fireTimeout = () => controller.abort()
      return controller.signal
    })

    // Django accepts, then never answers: the pending fetch rejects only
    // when aborted (same semantics as the platform's fetch on timeout).
    const fetchMock = vi.fn((_url: string | URL, init?: RequestInit) =>
      new Promise<never>((_, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal!.reason))
      })
    )
    vi.stubGlobal('fetch', fetchMock)

    const pending = startMerchCheckout({
      items: [{ variantId: 'v-1', quantity: 1, fulfillment: 'pickup' }],
      method: 'fpx',
      shippingAddress: null,
    })

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    // every fetchDjangoApi call gets the 15s bound (shorter than the
    // api-side 20s HitPay outbound window)
    expect(timeoutSpy).toHaveBeenCalledWith(15_000)

    fireTimeout()
    const result = await pending

    expect(result).toMatchObject({ ok: false, checkoutId: 'chk-1' })
    expect(result.error).toBeTruthy()
  })
})

describe('DjangoApiError and getDjangoConfig', () => {
  const prevUrl = process.env.DJANGO_URL
  const prevKey = process.env.INTERNAL_API_KEY

  afterEach(() => {
    if (prevUrl === undefined) delete process.env.DJANGO_URL
    else process.env.DJANGO_URL = prevUrl
    if (prevKey === undefined) delete process.env.INTERNAL_API_KEY
    else process.env.INTERNAL_API_KEY = prevKey
  })

  it('preserves DjangoApiError metadata and fails fast when Django config env vars are missing', () => {
    const err = new DjangoApiError('bad request', { amount: ['invalid'] }, 400)
    expect(err.name).toBe('DjangoApiError')
    expect(err.status).toBe(400)
    expect(err.errors).toEqual({ amount: ['invalid'] })
    expect(new DjangoApiError('unknown').status).toBe(0)

    delete process.env.DJANGO_URL
    expect(() => getDjangoConfig()).toThrow(/INTERNAL_API_KEY \/ DJANGO_URL not configured/)

    process.env.DJANGO_URL = 'http://django-test.local'
    delete process.env.INTERNAL_API_KEY
    expect(() => getDjangoConfig()).toThrow(/INTERNAL_API_KEY \/ DJANGO_URL not configured/)
  })
})
