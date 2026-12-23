// Covers: UAT #9 server action confirmFreeRegistration + createHitpayCheckout free-category guard

import { describe, it, expect, vi, beforeEach } from 'vitest'

const h = vi.hoisted(() => ({
  rpc: vi.fn(),
  from: vi.fn(),
  revalidatePath: vi.fn(),
  fetchDjangoApi: vi.fn(),
}))

vi.mock('next/cache', () => ({
  revalidatePath: h.revalidatePath,
}))

vi.mock('next/navigation', () => ({
  redirect: vi.fn(),
}))

vi.mock('@/lib/django', () => ({
  DjangoApiError: class DjangoApiError extends Error {
    status: number
    constructor(message: string, status: number) {
      super(message)
      this.status = status
    }
  },
  fetchDjangoApi: h.fetchDjangoApi,
}))

vi.mock('@/lib/auth/requireUser', () => ({
  requireAuth: async () => ({
    supabase: {
      rpc: h.rpc,
      from: h.from,
    },
    user: { id: 'user-1', email: 'runner@example.com' },
  }),
}))

import { confirmFreeRegistration, createHitpayCheckout } from '@/components/events/actions'

describe('confirmFreeRegistration server action', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('calls confirm_free_registration RPC and revalidates runner event routes', async () => {
    h.rpc.mockResolvedValue({
      data: { id: 'reg-1', event_id: 'evt-1', bib_number: 'P01', payment_status: 'waived' },
      error: null,
    })

    const result = await confirmFreeRegistration('reg-1')
    expect(h.rpc).toHaveBeenCalledWith('confirm_free_registration', {
      p_registration_id: 'reg-1',
    })
    expect(result).toEqual({ ok: true, bibNumber: 'P01', paymentStatus: 'waived' })
    expect(h.revalidatePath).toHaveBeenCalledWith('/runner/events/evt-1')
    expect(h.revalidatePath).toHaveBeenCalledWith('/runner/events/evt-1/payment')
    expect(h.revalidatePath).toHaveBeenCalledWith('/runner/events/evt-1/bib')
  })

  it('returns an error when the RPC rejects a paid category', async () => {
    h.rpc.mockResolvedValue({
      data: null,
      error: { message: 'This category requires payment' },
    })

    const result = await confirmFreeRegistration('reg-paid')
    expect(result).toEqual({ ok: false, error: 'This category requires payment' })
    expect(h.revalidatePath).not.toHaveBeenCalled()
  })
})

describe('createHitpayCheckout free-category guard', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('rejects price = 0 categories without calling Django checkout', async () => {
    h.from.mockReturnValue({
      select: () => ({
        eq: () => ({
          single: async () => ({
            data: {
              id: 'reg-free',
              event_id: 'evt-1',
              runner_id: 'runner-1',
              payment_status: 'pending',
              race_categories: { price: 0 },
            },
            error: null,
          }),
        }),
      }),
    })

    const result = await createHitpayCheckout({
      registrationId: 'reg-free',
      email: 'runner@example.com',
      name: 'Ali Runner',
    })
    expect(result).toEqual({
      ok: false,
      error: 'This category is free and has no registration fee — confirm it directly without payment.',
    })
    expect(h.fetchDjangoApi).not.toHaveBeenCalled()
  })
})
