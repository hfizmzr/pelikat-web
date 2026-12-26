// Covers: POST /api/payments/refund auth (admin + organizer + runner 403), full-refund-only,
// settlement guards, merch_checkout child guards, and manual_disbursement passthrough.

import { describe, it, expect, vi, beforeEach } from 'vitest'

const h = vi.hoisted(() => ({
  requireAuth: vi.fn(),
  getUserRole: vi.fn(),
  fetchDjangoApi: vi.fn(),
  paymentRow: null as Record<string, unknown> | null,
  childRows: [] as Array<Record<string, unknown>>,
}))

vi.mock('@/lib/auth/requireUser', () => ({ requireAuth: h.requireAuth }))
vi.mock('@/lib/auth/requireRole', () => ({ getUserRole: h.getUserRole }))
vi.mock('@/lib/django', async () => {
  const actual = await vi.importActual<typeof import('@/lib/django')>('@/lib/django')
  return { ...actual, fetchDjangoApi: h.fetchDjangoApi }
})
vi.mock('@/lib/supabase/service-role', () => ({
  supabaseAdmin: {
    from: (table: string) => ({
      select: () => ({
        eq: (col: string) => {
          if (table === 'payments' && col === 'provider_request_id') {
            return { maybeSingle: async () => ({ data: h.paymentRow }) }
          }
          if (table === 'payments' && col === 'parent_payment_id') {
            return Promise.resolve({ data: h.childRows })
          }
          return { maybeSingle: async () => ({ data: null }) }
        },
      }),
    }),
  },
}))

import { POST } from '@/app/api/payments/refund/route'
import { DjangoApiError } from '@/lib/django'

const post = (body: unknown) =>
  POST(
    new Request('http://localhost/api/payments/refund', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
  )

describe('POST /api/payments/refund', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    h.paymentRow = {
      id: 'pay-1',
      organizer_id: 'org-1',
      order_type: 'registration',
      amount: 50,
      refunded_amount: 0,
      status: 'completed',
      settlement_status: 'unsettled',
      payment_rail: 'fpx',
    }
    h.childRows = []
    h.getUserRole.mockReturnValue('organizer')
    h.requireAuth.mockResolvedValue({ user: { id: 'u-org', app_metadata: { organizer_id: 'org-1' } } })
    h.fetchDjangoApi.mockResolvedValue({ status: 'refunded', refund_id: 'ref-1' })
  })

  it('rejects runners with 403', async () => {
    h.getUserRole.mockReturnValue('runner')
    h.requireAuth.mockResolvedValue({ user: { id: 'u-runner', app_metadata: {} } })
    const res = await post({ provider_request_id: 'pr-1' })
    expect(res.status).toBe(403)
    expect(h.fetchDjangoApi).not.toHaveBeenCalled()
  })

  it('allows admin to refund null-organizer payments (merch_checkout / Pelikat photos)', async () => {
    h.getUserRole.mockReturnValue('admin')
    h.requireAuth.mockResolvedValue({ user: { id: 'u-admin', app_metadata: { role: 'admin' } } })
    h.paymentRow = {
      id: 'pay-parent',
      organizer_id: null,
      order_type: 'photo_unlock',
      amount: 25,
      refunded_amount: 0,
      status: 'completed',
      settlement_status: 'not_applicable',
      payment_rail: 'card',
    }
    const res = await post({ provider_request_id: 'pr-photo' })
    expect(res.status).toBe(200)
    expect(h.fetchDjangoApi).toHaveBeenCalledWith('/payments/refund', {
      method: 'POST',
      body: JSON.stringify({ provider_request_id: 'pr-photo', actor_id: 'u-admin' }),
    })
  })

  it('rejects organizers trying to refund another organizer payment', async () => {
    h.paymentRow = { ...h.paymentRow!, organizer_id: 'org-other' }
    const res = await post({ provider_request_id: 'pr-1' })
    expect(res.status).toBe(403)
    expect(h.fetchDjangoApi).not.toHaveBeenCalled()
  })

  it('enforces full refunds only (rejects partial amounts with 409)', async () => {
    const res = await post({ provider_request_id: 'pr-1', amount: 20 })
    expect(res.status).toBe(409)
    expect((await res.json()).error).toMatch(/full refund/i)
    expect(h.fetchDjangoApi).not.toHaveBeenCalled()
  })

  it('blocks queued or disbursed payments with 409', async () => {
    for (const status of ['queued', 'disbursed']) {
      h.paymentRow = { ...h.paymentRow!, settlement_status: status }
      const res = await post({ provider_request_id: 'pr-1' })
      expect(res.status).toBe(409)
    }
    expect(h.fetchDjangoApi).not.toHaveBeenCalled()
  })

  it('blocks merch_checkout refund when a child order is queued or already refunded', async () => {
    h.getUserRole.mockReturnValue('admin')
    h.requireAuth.mockResolvedValue({ user: { id: 'u-admin', app_metadata: { role: 'admin' } } })
    h.paymentRow = { ...h.paymentRow!, organizer_id: null, order_type: 'merch_checkout' }
    h.childRows = [{ id: 'c1', status: 'completed', settlement_status: 'queued' }]
    expect((await post({ provider_request_id: 'pr-1' })).status).toBe(409)
    h.childRows = [{ id: 'c1', status: 'refunded', settlement_status: 'unsettled' }]
    expect((await post({ provider_request_id: 'pr-1' })).status).toBe(409)
    expect(h.fetchDjangoApi).not.toHaveBeenCalled()
  })

  it('passes through Django 422 manual_disbursement error body intact', async () => {
    h.fetchDjangoApi.mockRejectedValue(
      new DjangoApiError('Django API error: manual', undefined, 422, {
        error: 'Rail requires manual disbursement; refund not forwarded',
        refund_blocked_reason: 'manual_disbursement',
      })
    )
    const res = await post({ provider_request_id: 'pr-1' })
    expect(res.status).toBe(422)
    expect(await res.json()).toEqual({
      error: 'Rail requires manual disbursement; refund not forwarded',
      refund_blocked_reason: 'manual_disbursement',
    })
  })
})
