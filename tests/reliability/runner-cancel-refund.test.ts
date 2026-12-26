// Covers: runner self-cancellation (paid -> HitPay full refund, manual rail refusal,
// settled refusal, checked-in refusal, pending/waived -> cancel_registration RPC).

import { describe, it, expect, vi, beforeEach } from 'vitest'

const h = vi.hoisted(() => ({
  requireAuth: vi.fn(),
  revalidatePath: vi.fn(),
  fetchDjangoApi: vi.fn(),
  rpc: vi.fn(),
  profile: { id: 'runner-1' } as Record<string, unknown> | null,
  registration: null as Record<string, unknown> | null,
  payment: null as Record<string, unknown> | null,
}))

vi.mock('next/cache', () => ({ revalidatePath: h.revalidatePath }))
vi.mock('@/lib/auth/requireUser', () => ({ requireAuth: h.requireAuth }))
vi.mock('@/lib/django', async () => {
  const actual = await vi.importActual<typeof import('@/lib/django')>('@/lib/django')
  return { ...actual, fetchDjangoApi: h.fetchDjangoApi }
})
vi.mock('@/lib/supabase/service-role', () => ({
  supabaseAdmin: {
    from: () => ({
      select: () => ({
        eq: () => ({
          eq: () => ({
            eq: () => ({
              order: () => ({
                limit: () => ({
                  maybeSingle: async () => ({ data: h.payment }),
                }),
              }),
            }),
          }),
        }),
      }),
    }),
  },
}))

import { cancelRunnerRegistration } from '@/lib/actions/refunds'
import { DjangoApiError } from '@/lib/django'

function mockCallerSupabase() {
  return {
    rpc: h.rpc,
    from: (table: string) => ({
      select: () => {
        if (table === 'runner_profiles') {
          return { eq: () => ({ single: async () => ({ data: h.profile }) }) }
        }
        return {
          eq: () => ({
            eq: () => ({
              single: async () => ({ data: h.registration }),
            }),
          }),
        }
      },
    }),
  }
}

describe('cancelRunnerRegistration', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    h.profile = { id: 'runner-1' }
    h.registration = { id: 'reg-1', payment_status: 'paid', checked_in: false }
    h.payment = {
      id: 'pay-1',
      provider_request_id: 'pr-1',
      status: 'completed',
      settlement_status: 'unsettled',
      payment_rail: 'fpx',
    }
    h.rpc.mockResolvedValue({ error: null })
    h.fetchDjangoApi.mockResolvedValue({ status: 'refunded', refund_id: 'ref-1' })
    h.requireAuth.mockResolvedValue({ supabase: mockCallerSupabase(), user: { id: 'u-1' } })
  })

  it('refunds a paid registration through Django/HitPay without deleting the row', async () => {
    const res = await cancelRunnerRegistration('evt-1')
    expect(res).toEqual({
      ok: true,
      refunded: true,
      message: 'Registration cancelled and a full refund has been initiated via HitPay.',
    })
    expect(h.fetchDjangoApi).toHaveBeenCalledWith('/payments/refund', {
      method: 'POST',
      body: JSON.stringify({ provider_request_id: 'pr-1', actor_id: 'u-1' }),
    })
    expect(h.rpc).not.toHaveBeenCalled()
    expect(h.revalidatePath).toHaveBeenCalledWith('/runner/events/evt-1')
  })

  it('refuses cancellation on manual-disbursement rails (422) without calling cancel_registration', async () => {
    h.fetchDjangoApi.mockRejectedValue(
      new DjangoApiError('Django API error: Rail requires manual disbursement', undefined, 422, {
        refund_blocked_reason: 'manual_disbursement',
      })
    )
    const res = await cancelRunnerRegistration('evt-1')
    expect(res.ok).toBe(false)
    if (!res.ok) expect(res.manualRefundRequired).toBe(true)
    expect(h.rpc).not.toHaveBeenCalled()
  })

  it('blocks self-cancellation when payment is queued or disbursed for payout', async () => {
    for (const settlement_status of ['queued', 'disbursed']) {
      h.payment = { ...h.payment!, settlement_status }
      const res = await cancelRunnerRegistration('evt-1')
      expect(res.ok).toBe(false)
    }
    expect(h.fetchDjangoApi).not.toHaveBeenCalled()
    expect(h.rpc).not.toHaveBeenCalled()
  })

  it('blocks cancellation after check-in', async () => {
    h.registration = { id: 'reg-1', payment_status: 'paid', checked_in: true }
    const res = await cancelRunnerRegistration('evt-1')
    expect(res).toEqual({ ok: false, error: 'Cannot cancel after check-in.' })
    expect(h.fetchDjangoApi).not.toHaveBeenCalled()
    expect(h.rpc).not.toHaveBeenCalled()
  })

  it('deletes pending and waived registrations via cancel_registration RPC', async () => {
    for (const payment_status of ['pending', 'waived']) {
      h.registration = { id: 'reg-1', payment_status, checked_in: false }
      const res = await cancelRunnerRegistration('evt-1')
      expect(res).toEqual({ ok: true, refunded: false, message: 'Registration cancelled.' })
    }
    expect(h.rpc).toHaveBeenCalledWith('cancel_registration', { p_registration_id: 'reg-1' })
    expect(h.fetchDjangoApi).not.toHaveBeenCalled()
  })
})
