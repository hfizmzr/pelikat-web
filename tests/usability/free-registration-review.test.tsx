// Covers: UAT #9 (RM 0 free registration flow) and UAT #28 (UC11 review step + shirt size picker)

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react'
import { readFileSync } from 'fs'
import { join, dirname } from 'path'
import { fileURLToPath } from 'url'

const here = dirname(fileURLToPath(import.meta.url))
const read = (...parts: string[]) => readFileSync(join(here, '..', '..', ...parts), 'utf-8')

const h = vi.hoisted(() => ({
  rpc: vi.fn(),
  updateEq: vi.fn(),
  update: vi.fn(),
  getUser: vi.fn(),
  refresh: vi.fn(),
  confirmFreeRegistration: vi.fn(),
  toastWarning: vi.fn(),
  callOrder: [] as string[],
  registration: {
    id: 'reg-free-1',
    bib_number: null as string | null,
    payment_status: 'pending',
    checked_in: false,
    events: { name: 'JB Ultra Marathon 2027', event_date: '2027-03-01', event_type: 'physical' },
    race_categories: { name: 'Official Pacer', price: 0 },
  },
}))

vi.mock('sonner', () => ({
  toast: { warning: h.toastWarning, error: vi.fn(), success: vi.fn() },
}))

vi.mock('@/components/ui/select', () => ({
  Select: ({
    value,
    onValueChange,
    disabled,
    children,
  }: {
    value?: string
    onValueChange: (value: string) => void
    disabled?: boolean
    children: React.ReactNode
  }) => (
    <select
      id="review_t_shirt_size"
      value={value ?? ''}
      disabled={disabled}
      onChange={(e) => onValueChange(e.target.value)}
    >
      <option value="">Select size</option>
      {children}
    </select>
  ),
  SelectTrigger: () => null,
  SelectValue: () => null,
  SelectContent: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  SelectItem: ({ value, children }: { value: string; children: React.ReactNode }) => (
    <option value={value}>{children}</option>
  ),
}))

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: h.refresh, back: vi.fn() }),
  useParams: () => ({ id: 'evt-jb-1' }),
}))

vi.mock('@/components/events/actions', () => ({
  confirmFreeRegistration: h.confirmFreeRegistration,
  createHitpayCheckout: vi.fn(),
  getPaymentStatus: vi.fn(),
}))

vi.mock('@/lib/actions/payments', () => ({
  confirmDummyPayment: vi.fn(),
}))

vi.mock('@/lib/payments/mock', () => ({
  createCheckout: vi.fn(),
  confirmPayment: vi.fn(),
  getPaymentProvider: () => 'hitpay',
}))

vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({
    auth: { getUser: h.getUser },
    rpc: h.rpc,
    from: (table: string) => {
      if (table === 'runner_profiles') {
        return {
          update: (payload: unknown) => {
            h.update(payload)
            return { eq: h.updateEq }
          },
          select: () => ({
            eq: () => ({
              single: async () => ({ data: { id: 'runner-1', full_name: 'Ali Runner' } }),
            }),
          }),
        }
      }
      if (table === 'registrations') {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                single: async () => ({ data: h.registration }),
              }),
              single: async () => ({ data: { bib_number: h.registration.bib_number } }),
            }),
          }),
        }
      }
      return {}
    },
  }),
}))

import { RunnerRegistrationActions } from '@/components/events/runner-registration-actions'
import PaymentPage from '@/app/runner/events/[id]/payment/page'

const BASE_RUNNER = {
  name: 'Ali Runner',
  email: 'ali@example.com',
  tShirtSize: 'M' as string | null,
  emergencyContactName: 'Siti',
  emergencyContactPhone: '0123456789',
  dob: '1995-05-10',
  gender: 'M',
  phone: '0129998888',
  icOnFile: true,
}

const FREE_CAT = {
  id: 'cat-free',
  name: 'Official Pacer',
  gender: null,
  min_age: null,
  max_age: null,
  price: 0,
  max_slots: 20,
}

const PAID_CAT = {
  id: 'cat-paid',
  name: 'Open 10K',
  gender: null,
  min_age: null,
  max_age: null,
  price: 65,
  max_slots: 200,
}

describe('Migration 107: free category registration contract', () => {
  const sql = read('supabase', 'migrations', '107_free_category_registration.sql')

  it('confirms only explicit price = 0 categories as waived and allocates BIB inside register_for_event', () => {
    expect(sql).toContain('v_is_free := (v_cat_price is not null and v_cat_price = 0);')
    expect(sql).toContain("case when v_is_free then 'waived' else 'pending' end")
    expect(sql).toContain('perform public.allocate_bib(v_registration.id);')
    expect(sql).toContain('for update of c;')
  })

  it('confirm_free_registration guards ownership, pending status, lock order, and exact price = 0', () => {
    expect(sql).toContain('create or replace function public.confirm_free_registration(')
    expect(sql).toContain("if v_registration.payment_status <> 'pending' then")
    expect(sql).toContain("if v_cat_price is null or v_cat_price <> 0 then")
    expect(sql).toContain("raise exception 'This category requires payment';")
    expect(sql).toContain('revoke execute on function public.confirm_free_registration(uuid) from public, anon;')
    expect(sql).toContain('grant execute on function public.confirm_free_registration(uuid) to authenticated;')
    expect(sql).toContain('revoke execute on function public.register_for_event(uuid, uuid) from public, anon;')
    expect(sql).toContain('grant execute on function public.register_for_event(uuid, uuid) to authenticated;')
  })

  it('uses SQL -- comments only', () => {
    expect(sql).not.toMatch(/^\s*\/\//m)
  })
})

describe('RunnerRegistrationActions review step & free display (UAT #9, #28)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    h.callOrder = []
    h.getUser.mockResolvedValue({ data: { user: { id: 'user-1', email: 'ali@example.com' } } })
    h.updateEq.mockImplementation(async () => {
      h.callOrder.push('update_profile')
      return { error: null }
    })
    h.rpc.mockImplementation(async () => {
      h.callOrder.push('register_for_event')
      return { error: null }
    })
  })

  afterEach(() => {
    cleanup()
  })

  it('opens a review step with Free (RM 0) before calling register_for_event', async () => {
    render(
      <RunnerRegistrationActions
        eventId="evt-jb-1"
        eventName="JB Ultra Marathon 2027"
        categories={[FREE_CAT, PAID_CAT]}
        hasRunnerProfile
        runner={BASE_RUNNER}
      />
    )

    expect(screen.getByText('Free (RM 0)')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Register now' }))

    // Review dialog opened; RPC must NOT have fired yet.
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
    expect(screen.getByText('Review registration')).toBeInTheDocument()
    expect(screen.getByText(/no payment required/i)).toBeInTheDocument()
    expect(h.rpc).not.toHaveBeenCalled()

    // Confirm with saved shirt size M (unchanged -> skips profile update).
    fireEvent.click(screen.getByRole('button', { name: 'Confirm free registration' }))
    await waitFor(() =>
      expect(h.rpc).toHaveBeenCalledWith('register_for_event', {
        p_event_id: 'evt-jb-1',
        p_category_id: 'cat-free',
      })
    )
    expect(h.update).not.toHaveBeenCalled()
    expect(h.refresh).toHaveBeenCalled()
  })

  it('shows RM fee and requires a shirt size before confirming a physical paid event', async () => {
    render(
      <RunnerRegistrationActions
        eventId="evt-jb-1"
        categories={[PAID_CAT]}
        hasRunnerProfile
        runner={{ ...BASE_RUNNER, tShirtSize: null }}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: 'Register now' }))
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
    expect(screen.getAllByText('RM 65').length).toBeGreaterThanOrEqual(2)

    fireEvent.click(screen.getByRole('button', { name: 'Confirm registration' }))
    expect(await screen.findByText('Choose a t-shirt size before confirming.')).toBeInTheDocument()
    expect(h.rpc).not.toHaveBeenCalled()
  })

  it('allows confirming a virtual event without picking a shirt size', async () => {
    render(
      <RunnerRegistrationActions
        eventId="evt-virt-1"
        isVirtual
        categories={[FREE_CAT]}
        hasRunnerProfile
        runner={{ ...BASE_RUNNER, tShirtSize: null }}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: 'Register now' }))
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
    expect(screen.queryByLabelText('T-shirt size')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Confirm free registration' }))
    await waitFor(() =>
      expect(h.rpc).toHaveBeenCalledWith('register_for_event', {
        p_event_id: 'evt-virt-1',
        p_category_id: 'cat-free',
      })
    )
  })

  it('calls register_for_event before updating runner_profiles.t_shirt_size', async () => {
    render(
      <RunnerRegistrationActions
        eventId="evt-jb-1"
        categories={[FREE_CAT]}
        hasRunnerProfile
        runner={BASE_RUNNER}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: 'Register now' }))
    fireEvent.change(await screen.findByLabelText('T-shirt size'), { target: { value: 'L' } })
    fireEvent.click(screen.getByRole('button', { name: 'Confirm free registration' }))

    await waitFor(() => expect(h.update).toHaveBeenCalledWith({ t_shirt_size: 'L' }))
    expect(h.callOrder).toEqual(['register_for_event', 'update_profile'])
    expect(h.refresh).toHaveBeenCalled()
  })

  it('does not update runner_profiles.t_shirt_size when register_for_event fails', async () => {
    h.rpc.mockResolvedValue({ error: { message: 'Category is full' } })

    render(
      <RunnerRegistrationActions
        eventId="evt-jb-1"
        categories={[FREE_CAT]}
        hasRunnerProfile
        runner={BASE_RUNNER}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: 'Register now' }))
    fireEvent.change(await screen.findByLabelText('T-shirt size'), { target: { value: 'L' } })
    fireEvent.click(screen.getByRole('button', { name: 'Confirm free registration' }))

    expect(await screen.findByText('Category is full')).toBeInTheDocument()
    expect(h.update).not.toHaveBeenCalled()
    expect(h.toastWarning).not.toHaveBeenCalled()
  })

  it('shows a non-blocking warning toast if shirt-size save fails after registration succeeds', async () => {
    h.updateEq.mockResolvedValue({ error: { message: 'profile write failed' } })

    render(
      <RunnerRegistrationActions
        eventId="evt-jb-1"
        categories={[FREE_CAT]}
        hasRunnerProfile
        runner={BASE_RUNNER}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: 'Register now' }))
    fireEvent.change(await screen.findByLabelText('T-shirt size'), { target: { value: 'L' } })
    fireEvent.click(screen.getByRole('button', { name: 'Confirm free registration' }))

    await waitFor(() => expect(h.toastWarning).toHaveBeenCalledWith(
      'Registration saved, but your saved t-shirt size could not be updated.'
    ))
    expect(h.refresh).toHaveBeenCalled()
  })
})

describe('PaymentPage legacy pending RM 0 handling (UAT #9)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    h.getUser.mockResolvedValue({ data: { user: { id: 'user-1', email: 'ali@example.com' } } })
    h.registration = {
      id: 'reg-free-1',
      bib_number: null,
      payment_status: 'pending',
      checked_in: false,
      events: { name: 'JB Ultra Marathon 2027', event_date: '2027-03-01', event_type: 'physical' },
      race_categories: { name: 'Official Pacer', price: 0 },
    }
  })

  afterEach(() => {
    cleanup()
  })

  it('confirms a pending RM 0 registration without entering HitPay checkout', async () => {
    h.confirmFreeRegistration.mockResolvedValue({
      ok: true,
      bibNumber: 'P01',
      paymentStatus: 'waived',
    })

    render(<PaymentPage />)

    expect(await screen.findByText('Free (RM 0)')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /pay rm 0/i })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Confirm free registration' }))

    await waitFor(() => expect(h.confirmFreeRegistration).toHaveBeenCalledWith('reg-free-1'))
    expect(await screen.findByText('Registration confirmed')).toBeInTheDocument()
    expect(screen.getAllByText('P01').length).toBeGreaterThanOrEqual(1)
  })

  it('shows confirmed state with BIB immediately when revisiting an already-waived RM 0 registration', async () => {
    h.registration = {
      ...h.registration,
      bib_number: 'P02',
      payment_status: 'waived',
    }

    render(<PaymentPage />)

    expect(await screen.findByText('Registration confirmed')).toBeInTheDocument()
    expect(screen.getAllByText('P02').length).toBeGreaterThanOrEqual(1)
    expect(screen.queryByRole('button', { name: 'Confirm free registration' })).not.toBeInTheDocument()
    expect(h.confirmFreeRegistration).not.toHaveBeenCalled()
  })

  it('shows a neutral status card without confirm CTA for a refunded RM 0 registration', async () => {
    h.registration = {
      ...h.registration,
      bib_number: 'P03',
      payment_status: 'refunded',
    }

    render(<PaymentPage />)

    expect(await screen.findByText('Registration refunded')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Confirm free registration' })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Back to event' })).toHaveAttribute('href', '/runner/events/evt-jb-1')
    expect(h.confirmFreeRegistration).not.toHaveBeenCalled()
  })
})
