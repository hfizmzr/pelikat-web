// Covers: FR-71 (UC16 checkout via gateway), NFR10 — merch checkout retry (098: one checkout, one payment)

import { describe, it, expect, vi, beforeEach } from 'vitest'

// ── Hoisted mocks ───────────────────────────────────────────────
const h = vi.hoisted(() => ({
  rpc: vi.fn(),
  fetchDjangoApi: vi.fn(),
  rows: {} as Record<string, unknown>,
}))

const CHECKOUT = { id: 'chk-1', checkout_number: 'PC-000001', total_amount: 25, status: 'pending' }
const LEGACY_ORDER = { id: 'ord-1', order_number: 'MR-1', total_amount: 25, status: 'pending', checkout_id: null }
const PROFILE = { id: 'p-1', full_name: 'Run Runner' }

vi.mock('@/lib/auth/requireUser', () => ({
  requireAuth: async () => ({
    supabase: {
      rpc: h.rpc,
      from: (table: string) => ({
        select: () => ({
          eq: () => ({
            // profile queries use .single(), checkout/order queries .maybeSingle()
            single: async () => ({ data: PROFILE, error: null }),
            maybeSingle: async () => ({ data: h.rows[table] ?? null, error: null }),
          }),
        }),
      }),
    },
    user: { id: 'u-1', email: 'runner@pelikat.test' },
  }),
}))

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))

vi.mock('@/lib/django', () => ({
  DjangoApiError: class MockDjangoApiError extends Error {
    readonly status: number
    constructor(message: string, errors?: unknown, status?: number) {
      super(message)
      this.name = 'DjangoApiError'
      this.errors = errors
      this.status = status ?? 0
    }
  },
  fetchDjangoApi: h.fetchDjangoApi,
}))

import {
  cancelMerchCheckout,
  resumeLegacyMerchOrder,
  resumeMerchCheckout,
  startMerchCheckout,
} from '@/components/merch/store-actions'

const ADDRESS = {
  recipient_name: 'Run Runner',
  phone: '012-345 6789',
  line1: '1 Jalan Larian',
  postcode: '50450',
  city: 'Kuala Lumpur',
  state: 'WP Kuala Lumpur',
}

const pickupInput = {
  items: [{ variantId: 'v-1', quantity: 1, fulfillment: 'pickup' as const }],
  method: 'fpx' as const,
  shippingAddress: null,
}

beforeEach(() => {
  h.rpc.mockReset()
  h.fetchDjangoApi.mockReset()
  h.rows = { merch_checkouts: CHECKOUT, merch_orders: LEGACY_ORDER }
  h.rpc.mockResolvedValue({
    data: [
      {
        checkout_id: CHECKOUT.id,
        checkout_number: CHECKOUT.checkout_number,
        total_amount: CHECKOUT.total_amount,
        order_count: 1,
      },
    ],
    error: null,
  })
})

describe('merch checkout: /payments/create failure keeps the reserved checkout', () => {
  it('surfaces the reserved checkoutId, then the retry resumes THAT checkout (no new merch_checkout)', async () => {
    h.fetchDjangoApi.mockRejectedValue(new Error('gateway down'))

    const failed = await startMerchCheckout(pickupInput)
    expect(failed.ok).toBe(false)
    if (failed.ok) return
    expect(failed.error).toBeTruthy()
    expect(failed.checkoutId).toBe(CHECKOUT.id)
    expect(h.rpc).toHaveBeenCalledTimes(1)
    expect(h.fetchDjangoApi).toHaveBeenCalledTimes(1)

    // retry path: resume the SAME checkout — merch_checkout is never called again
    h.fetchDjangoApi.mockResolvedValue({ checkout_url: 'https://pay.hitpay.pelikat.test/merch' })
    const resumed = await resumeMerchCheckout(failed.checkoutId!)
    expect(resumed).toMatchObject({ ok: true, data: { checkoutUrl: 'https://pay.hitpay.pelikat.test/merch' } })
    expect(h.rpc).toHaveBeenCalledTimes(1)
    const [endpoint, init] = h.fetchDjangoApi.mock.calls.at(-1)!
    expect(endpoint).toBe('/payments/create')
    const body = JSON.parse(init.body as string)
    expect(body).toMatchObject({
      order_type: 'merch_checkout',
      merch_checkout_id: CHECKOUT.id,
      runner_id: PROFILE.id,
    })
    expect(body.merch_order_id).toBeUndefined()
    expect(body.redirect_url).toMatch(/\/runner\/merch\/checkouts\/chk-1$/)
  })

  it('happy path: one RPC with variant/quantity/fulfilment lines, no client price', async () => {
    h.fetchDjangoApi.mockResolvedValue({ checkout_url: 'https://pay.hitpay.pelikat.test/merch' })

    const result = await startMerchCheckout(pickupInput)
    expect(result).toMatchObject({
      ok: true,
      data: { checkoutId: CHECKOUT.id, checkoutUrl: 'https://pay.hitpay.pelikat.test/merch' },
    })
    expect(h.rpc).toHaveBeenCalledWith('merch_checkout', {
      p_items: [{ variant_id: 'v-1', quantity: 1, fulfillment: 'pickup' }],
      p_payment_method: 'fpx',
      p_shipping_address: null,
    })
  })

  it('sends the delivery address only when a line is delivered', async () => {
    h.fetchDjangoApi.mockResolvedValue({ checkout_url: 'https://pay.hitpay.pelikat.test/merch' })

    await startMerchCheckout({
      items: [
        { variantId: 'v-1', quantity: 1, fulfillment: 'pickup' },
        { variantId: 'v-2', quantity: 2, fulfillment: 'delivery' },
      ],
      method: 'card',
      shippingAddress: ADDRESS,
    })
    expect(h.rpc.mock.calls[0][1]).toMatchObject({ p_shipping_address: ADDRESS })

    h.rpc.mockClear()
    await startMerchCheckout({ ...pickupInput, shippingAddress: ADDRESS })
    expect(h.rpc.mock.calls[0][1]).toMatchObject({ p_shipping_address: null })
  })

  it('rejects a delivery checkout without a valid address before reserving stock', async () => {
    const missing = await startMerchCheckout({
      items: [{ variantId: 'v-2', quantity: 1, fulfillment: 'delivery' }],
      method: 'fpx',
      shippingAddress: null,
    })
    expect(missing).toMatchObject({ ok: false, error: 'Add a delivery address.' })

    const badPostcode = await startMerchCheckout({
      items: [{ variantId: 'v-2', quantity: 1, fulfillment: 'delivery' }],
      method: 'fpx',
      shippingAddress: { ...ADDRESS, postcode: '123' },
    })
    expect(badPostcode).toMatchObject({ ok: false, error: 'Enter a 5-digit postcode.' })
    expect(h.rpc).not.toHaveBeenCalled()
  })

  it('surfaces RPC validation errors (e.g. closed deadline) without calling Django', async () => {
    h.rpc.mockResolvedValue({ data: null, error: { message: 'Orders for Tee closed on 1 Dec 2026' } })
    const result = await startMerchCheckout(pickupInput)
    expect(result).toEqual({ ok: false, error: 'Orders for Tee closed on 1 Dec 2026' })
    expect(h.fetchDjangoApi).not.toHaveBeenCalled()
  })

  it('refuses to resume a checkout that is no longer pending', async () => {
    h.rows.merch_checkouts = { ...CHECKOUT, status: 'paid' }
    const result = await resumeMerchCheckout(CHECKOUT.id)
    expect(result).toMatchObject({ ok: false })
    expect(h.fetchDjangoApi).not.toHaveBeenCalled()
  })
})

describe('pending orders created before 098', () => {
  it('resume a legacy order as order_type merch', async () => {
    h.fetchDjangoApi.mockResolvedValue({ checkout_url: 'https://pay.hitpay.pelikat.test/legacy' })
    const result = await resumeLegacyMerchOrder(LEGACY_ORDER.id)
    expect(result).toMatchObject({ ok: true })
    const body = JSON.parse(h.fetchDjangoApi.mock.calls[0][1].body as string)
    expect(body).toMatchObject({ order_type: 'merch', merch_order_id: LEGACY_ORDER.id })
    expect(body.redirect_url).toMatch(/\/runner\/merch\/orders\/ord-1$/)
  })

  it('an order that belongs to a checkout resumes the checkout instead', async () => {
    h.rows.merch_orders = { ...LEGACY_ORDER, checkout_id: CHECKOUT.id }
    h.fetchDjangoApi.mockResolvedValue({ checkout_url: 'https://pay.hitpay.pelikat.test/merch' })
    await resumeLegacyMerchOrder(LEGACY_ORDER.id)
    const body = JSON.parse(h.fetchDjangoApi.mock.calls[0][1].body as string)
    expect(body).toMatchObject({ order_type: 'merch_checkout', merch_checkout_id: CHECKOUT.id })
  })
})

describe('cancelMerchCheckout', () => {
  it('calls merch_cancel_checkout with p_checkout_id and best-effort POST /payments/cancel', async () => {
    h.rpc.mockResolvedValue({ data: true, error: null })
    h.fetchDjangoApi.mockResolvedValue({ cancelled: 1 })
    expect(await cancelMerchCheckout(CHECKOUT.id)).toEqual({ ok: true, data: undefined })
    expect(h.rpc).toHaveBeenCalledWith('merch_cancel_checkout', { p_checkout_id: CHECKOUT.id })
    expect(h.fetchDjangoApi).toHaveBeenCalledWith('/payments/cancel', {
      method: 'POST',
      body: JSON.stringify({ order_type: 'merch_checkout', target_id: CHECKOUT.id }),
    })
  })

  it('still returns ok when best-effort /payments/cancel throws', async () => {
    h.rpc.mockResolvedValue({ data: true, error: null })
    h.fetchDjangoApi.mockRejectedValue(new Error('django unreachable'))
    expect(await cancelMerchCheckout(CHECKOUT.id)).toEqual({ ok: true, data: undefined })
  })

  it('reports a checkout that can no longer be cancelled', async () => {
    h.rpc.mockResolvedValue({ data: false, error: null })
    expect(await cancelMerchCheckout(CHECKOUT.id)).toMatchObject({ ok: false })
  })
})
