// Covers: FR-72–FR-73 (UC16 order confirmation/status), NFR12 — payment check while HitPay's webhook is late or lost

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const h = vi.hoisted(() => ({
  user: null as { id: string } | null,
  rows: {} as Record<string, string | null>,
  fetchDjangoApi: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: h.user } }) },
    from: (table: string) => ({
      select: () => ({
        eq: () => ({ maybeSingle: async () => ({ data: h.rows[table] ? { status: h.rows[table] } : null }) }),
      }),
    }),
  }),
}))

vi.mock('@/lib/django', async (original) => ({
  ...(await original<typeof import('@/lib/django')>()),
  fetchDjangoApi: h.fetchDjangoApi,
}))

import { DjangoApiError } from '@/lib/django'
import { GET } from '@/app/api/merch/payment-status/route'

const ID = '00000000-0000-4000-8000-000000000001'

async function ask(kind = 'checkout', id = ID) {
  const response = await GET(new NextRequest(`http://localhost/api/merch/payment-status?kind=${kind}&id=${id}`))
  return { code: response.status, status: (await response.json()).status, cache: response.headers.get('cache-control') }
}

beforeEach(() => {
  h.user = { id: 'u-1' }
  h.rows = { merch_checkouts: 'pending', merch_orders: 'pending' }
  h.fetchDjangoApi.mockReset()
})

describe('GET /api/merch/payment-status', () => {
  it('asks Django while pending and returns what it confirmed', async () => {
    h.fetchDjangoApi.mockImplementation(async () => {
      h.rows.merch_checkouts = 'paid'
    })
    expect(await ask()).toEqual({ code: 200, status: 'paid', cache: 'no-store, private' })
    expect(h.fetchDjangoApi).toHaveBeenCalledWith(`/payments/status?reference_number=${ID}`)
  })

  it('does not ask Django when the order is settled', async () => {
    h.rows.merch_orders = 'confirmed'
    expect(await ask('order')).toMatchObject({ code: 200, status: 'confirmed' })
    expect(h.fetchDjangoApi).not.toHaveBeenCalled()
  })

  it('answers without a redirect or Django when signed out, not the owner, or asked for nonsense', async () => {
    h.user = null
    expect(await ask()).toMatchObject({ code: 401, status: null })
    h.user = { id: 'u-1' }
    h.rows.merch_checkouts = null
    expect(await ask()).toMatchObject({ code: 404, status: null })
    expect(await ask('users')).toMatchObject({ code: 404, status: null })
    expect(await ask('order', 'nope')).toMatchObject({ code: 404, status: null })
    expect(h.fetchDjangoApi).not.toHaveBeenCalled()
  })

  it('stays pending when Django cannot answer', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    h.fetchDjangoApi.mockRejectedValueOnce(new DjangoApiError('Payment not found', undefined, 404))
    expect(await ask()).toMatchObject({ code: 200, status: 'pending' })
    expect(log).not.toHaveBeenCalled() // no payment started yet: normal
    h.fetchDjangoApi.mockRejectedValueOnce(new Error('timeout'))
    expect(await ask()).toMatchObject({ code: 200, status: 'pending' })
    expect(log).toHaveBeenCalledTimes(1)
    log.mockRestore()
  })
})
