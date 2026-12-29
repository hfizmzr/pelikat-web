// Covers: Track 2 UI (UC02/UC03/FR-04/FR-06/FR-74/FR-75) — Admin Billing & Blast Payout,
// Admin Commission Defaults & Overrides, Organizer Financial Multi-Stream Ledger, and
// Organizer Read-Only Effective Commission % Displays.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react'
import { prerender } from 'react-dom/static'

const h = vi.hoisted(() => ({
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  tables: {} as Record<string, unknown>,
  singleTables: {} as Record<string, unknown>,
}))

vi.mock('sonner', () => ({
  toast: {
    success: h.toastSuccess,
    error: h.toastError,
    info: vi.fn(),
  },
}))

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn() }),
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({
    auth: {
      getUser: vi.fn(async () => ({
        data: { user: { id: 'user-org-1', app_metadata: { organizer_id: 'org-1' } } },
      })),
    },
    from: (table: string) => {
      const resolveList = () => Promise.resolve({ data: h.tables[table] ?? [], error: null })
      const resolveSingle = () =>
        Promise.resolve({ data: h.singleTables[table] ?? null, error: null })
      const builder = {
        select: () => builder,
        eq: () => builder,
        neq: () => builder,
        in: () => builder,
        order: () => builder,
        range: () => builder,
        or: () => builder,
        limit: () => builder,
        single: () => resolveSingle(),
        maybeSingle: () => resolveSingle(),
        then: (res: (v: unknown) => void, rej: (v: unknown) => void) =>
          resolveList().then(res, rej),
      }
      return builder
    },
  })),
}))

vi.mock('@/components/events/add-category-dialog', () => ({
  AddCategoryDialog: () => <div>ADD-CATEGORY</div>,
}))
vi.mock('@/components/events/category-card-actions', () => ({
  CategoryCardActions: () => <div>CAT-ACTIONS</div>,
}))
vi.mock('@/components/merch/product-form-dialog', () => ({
  ProductFormDialog: () => <div>PRODUCT-FORM</div>,
}))
vi.mock('@/components/merch/actions', () => ({
  deleteMerchProduct: vi.fn(),
  setMerchProductActive: vi.fn(),
}))

import AdminBillingPage from '@/app/admin/billing/page'
import AdminSettingsPage from '@/app/admin/settings/page'
import OrganizerFinancialPage from '@/app/organizer/financial/page'
import OrganizerEventCategoriesPage from '@/app/organizer/events/[id]/categories/page'
import { ProductGrid } from '@/components/merch/product-grid'

async function toHtml(node: React.ReactElement): Promise<string> {
  const { prelude } = await prerender(node)
  let html = ''
  const reader = prelude.getReader()
  const decoder = new TextDecoder()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    html += decoder.decode(value, { stream: true })
  }
  return html + decoder.decode()
}

function activateTab(tab: HTMLElement) {
  fireEvent.mouseDown(tab, { button: 0 })
  fireEvent.click(tab)
}

beforeEach(() => {
  vi.clearAllMocks()
  h.tables = {}
  h.singleTables = {}
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('Track 2 UI: Admin Billing & Settlements Blast Payout', () => {
  const billingFixture = {
    success: true,
    summary: {
      grossVolume: 'RM 12,500.00',
      rawGrossVolume: 12500,
      commissionEarned: 'RM 625.00',
      rawCommissionEarned: 625,
      pendingPayoutsPayable: 'RM 4,750.00',
      rawPendingPayoutsPayable: 4750,
      disbursedPayouts: 'RM 7,125.00',
      rawDisbursedPayouts: 7125,
      pendingCount: 3,
      readyBatchCount: 1,
    },
    ledger: [
      {
        id: 'pay-1',
        orderType: 'registration',
        organizerId: 'org-1',
        organizerName: 'Pelikat Run Club',
        description: 'City 10K · BIB #1001',
        grossAmount: 100,
        feePctApplied: 5,
        platformFeeAmount: 5,
        netOrganizerAmount: 95,
        settlementStatus: 'queued',
        paymentStatus: 'completed',
        createdAt: '2026-12-09T10:00:00Z',
      },
    ],
  }

  const payoutsFixture = {
    success: true,
    batches: [
      {
        id: 'batch-1',
        organizerId: 'org-1',
        organizerName: 'Pelikat Run Club',
        organizerEmail: 'org@pelikat.my',
        bankName: 'Maybank',
        bankAccountHolder: 'Pelikat Run Club Sdn Bhd',
        scopeType: 'event_registration',
        eventId: 'evt-1',
        eventName: 'City 10K',
        periodClosedAt: '2026-12-08T23:59:59Z',
        grossTotal: 5000,
        feeTotal: 250,
        netPayout: 4750,
        status: 'ready',
        disbursedAt: null,
        disbursedBy: null,
        transferReference: null,
        notes: null,
        createdAt: '2026-12-09T00:00:00Z',
        itemCount: 50,
      },
    ],
  }

  it('renders the 4 commission/payout KPIs (no MRR) and validates + submits Blast Payout', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.startsWith('/api/admin/billing')) {
        return new Response(JSON.stringify(billingFixture), { status: 200 })
      }
      if (url.startsWith('/api/admin/payouts?') && (!init || init.method !== 'POST')) {
        return new Response(JSON.stringify(payoutsFixture), { status: 200 })
      }
      if (url === '/api/admin/payouts' && init?.method === 'POST') {
        return new Response(
          JSON.stringify({ success: true, createdCount: 1, batches: payoutsFixture.batches }),
          { status: 200 },
        )
      }
      if (url === '/api/admin/payouts/batch-1/disburse' && init?.method === 'POST') {
        return new Response(
          JSON.stringify({
            success: true,
            batch: { id: 'batch-1', status: 'disbursed', transferReference: 'DUITNOW-991' },
            emailStatus: 'sent',
          }),
          { status: 200 },
        )
      }
      return new Response(JSON.stringify({ success: false }), { status: 404 })
    })
    vi.stubGlobal('fetch', fetchMock)

    render(<AdminBillingPage />)

    await screen.findByText('RM 12,500.00')
    expect(screen.getByText('Gross volume')).toBeInTheDocument()
    expect(screen.getByText('Pelikat commission earned')).toBeInTheDocument()
    expect(screen.getByText('Pending payouts payable')).toBeInTheDocument()
    expect(screen.getByText('Disbursed payouts')).toBeInTheDocument()
    expect(screen.getByText('RM 625.00')).toBeInTheDocument()
    expect(screen.getByText('RM 4,750.00')).toBeInTheDocument()
    expect(screen.getByText('RM 7,125.00')).toBeInTheDocument()
    expect(screen.getByText('1 ready batch · 3 pending orders')).toBeInTheDocument()
    expect(screen.queryByText(/monthly recurring revenue/i)).not.toBeInTheDocument()

    // Switch to Settlements & Blast Payout tab
    activateTab(screen.getByRole('tab', { name: /Settlements & Blast Payout/i }))

    await screen.findByText('City 10K · 50 payments')
    expect(screen.getByText('Maybank · Pelikat Run Club Sdn Bhd')).toBeInTheDocument()

    // Generate ready batches
    fireEvent.click(screen.getByRole('button', { name: /Generate ready batches/i }))
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/admin/payouts',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({ action: 'generate' }),
        }),
      )
    })

    // Open Blast Payout modal
    fireEvent.click(screen.getByRole('button', { name: /Blast Payout/i }))
    await screen.findByLabelText(/Transfer reference/i)

    // Blank transfer reference fails validation client-side
    fireEvent.click(screen.getByRole('button', { name: /Confirm Blast Payout/i }))
    await screen.findByRole('alert')
    expect(screen.getByRole('alert')).toHaveTextContent(/Transfer reference is required/i)
    expect(fetchMock).not.toHaveBeenCalledWith(
      '/api/admin/payouts/batch-1/disburse',
      expect.anything(),
    )

    // Valid transfer reference submits disbursement
    fireEvent.change(screen.getByLabelText(/Transfer reference/i), {
      target: { value: '  DUITNOW-991  ' },
    })
    fireEvent.change(screen.getByLabelText(/Notes/i), {
      target: { value: 'Settled via Maybank' },
    })
    fireEvent.click(screen.getByRole('button', { name: /Confirm Blast Payout/i }))

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/admin/payouts/batch-1/disburse',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({
            transferReference: 'DUITNOW-991',
            notes: 'Settled via Maybank',
          }),
        }),
      )
    })
  })

  it('renders the Needs refund card when needsRefund has items and hides it when empty', async () => {
    const fetchWithItems = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.startsWith('/api/admin/billing')) {
        return new Response(
          JSON.stringify({
            ...billingFixture,
            needsRefund: [
              {
                id: 'nr-1',
                reason: 'duplicate_registration',
                providerRequestId: 'pr-dup-99',
                orderType: 'registration',
                amount: 50,
                paymentRail: 'fpx',
                refundBlockedReason: null,
                description: 'Duplicate race registration payment',
                createdAt: '2026-12-10T10:00:00Z',
              },
            ],
          }),
          { status: 200 },
        )
      }
      return new Response(JSON.stringify(payoutsFixture), { status: 200 })
    })
    vi.stubGlobal('fetch', fetchWithItems)

    const { unmount } = render(<AdminBillingPage />)
    await screen.findByText('Needs refund')
    expect(screen.getByText('Duplicate race registration payment')).toBeTruthy()
    expect(screen.getByText('pr-dup-99')).toBeTruthy()
    expect(screen.getAllByRole('button', { name: /refund/i }).length).toBeGreaterThan(0)
    unmount()

    const fetchEmpty = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.startsWith('/api/admin/billing')) {
        return new Response(JSON.stringify({ ...billingFixture, needsRefund: [] }), { status: 200 })
      }
      return new Response(JSON.stringify(payoutsFixture), { status: 200 })
    })
    vi.stubGlobal('fetch', fetchEmpty)
    render(<AdminBillingPage />)
    await screen.findByText('Transaction ledger')
    expect(screen.queryByText('Needs refund')).toBeNull()
  })
})

describe('Track 2 UI: Admin Settings Commission Defaults & Overrides', () => {
  const settingsFixture = {
    success: true,
    data: {
      platform_name: 'Pelikat',
      support_email: 'support@pelikat.com',
      feature_virtual_run: true,
      feature_photo_ai: true,
      feature_repc_collection: true,
      maintenance_mode: false,
      default_registration_fee_pct: 5,
      default_merch_fee_pct: 6,
      default_photo_fee_pct: 10,
    },
  }

  const commissionsFixture = {
    success: true,
    defaults: { registration: 5, merch: 6, photo: 10 },
    events: [
      {
        id: 'evt-1',
        name: 'Kuala Lumpur Run',
        eventType: 'physical',
        organizerId: 'org-1',
        organizerName: 'Pelikat Run Club',
        platformFeePct: 4.5,
        photoFeePct: null,
        effectiveRegistrationPct: 4.5,
        effectivePhotoPct: 10,
      },
      {
        id: 'evt-2',
        name: 'Virtual 5K Challenge',
        eventType: 'virtual',
        organizerId: 'org-1',
        organizerName: 'Pelikat Run Club',
        platformFeePct: null,
        photoFeePct: null,
        effectiveRegistrationPct: 5,
        effectivePhotoPct: null,
      },
    ],
    categories: [
      {
        id: 'cat-1',
        eventId: 'evt-1',
        eventName: 'Kuala Lumpur Run',
        eventType: 'physical',
        name: '21K Half',
        price: 120,
        platformFeePct: null,
        effectiveFeePct: 4.5,
        photoFeePct: null,
        effectivePhotoPct: 10,
      },
      {
        id: 'cat-2',
        eventId: 'evt-2',
        eventName: 'Virtual 5K Challenge',
        eventType: 'virtual',
        name: '5K Virtual',
        price: 45,
        platformFeePct: null,
        effectiveFeePct: 5,
        photoFeePct: null,
        effectivePhotoPct: null,
      },
    ],
    merchProducts: [
      {
        id: 'merch-1',
        eventId: 'evt-1',
        eventName: 'Kuala Lumpur Run',
        organizerId: 'org-1',
        organizerName: 'Pelikat Run Club',
        name: 'Finisher Tee',
        price: 55,
        platformFeePct: 8,
        effectiveFeePct: 8,
      },
    ],
  }

  it('the top Save changes button also saves edited rates, and stops on a bad one', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === 'PATCH') return new Response(JSON.stringify({ success: true }), { status: 200 })
      const body = String(input) === '/api/admin/settings' ? settingsFixture : commissionsFixture
      return new Response(JSON.stringify(body), { status: 200 })
    })
    vi.stubGlobal('fetch', fetchMock)
    const patches = () => fetchMock.mock.calls.filter(([, init]) => init?.method === 'PATCH')

    render(<AdminSettingsPage />)
    const merch = await screen.findByLabelText(/Merch default \(%\)/i)

    fireEvent.change(merch, { target: { value: '150' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    expect(h.toastError).toHaveBeenCalledWith('Merch commission must be between 0% and 100%')
    expect(patches()).toHaveLength(0)

    const override = await screen.findByLabelText(/Commission % for category 21K Half/i)
    fireEvent.change(override, { target: { value: '7' } })
    const loads = () => fetchMock.mock.calls.filter(([url]) => String(url) === '/api/admin/commissions').length
    const loadsBefore = loads()

    fireEvent.change(merch, { target: { value: '8' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    // One save at a time, and no edits that the running save would miss.
    expect(merch).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Save commission defaults' })).toBeDisabled()
    await waitFor(() => expect(patches()).toHaveLength(1))
    expect(JSON.parse(String(patches()[0][1]?.body)).settings).toMatchObject({
      default_merch_fee_pct: 8,
      maintenance_mode: false,
    })
    // Rates that were not edited are left alone.
    expect(JSON.parse(String(patches()[0][1]?.body)).settings).not.toHaveProperty('default_photo_fee_pct')
    expect(JSON.parse(String(patches()[0][1]?.body)).settings).not.toHaveProperty('default_registration_fee_pct')
    await waitFor(() => expect(screen.queryByText('Unsaved changes')).not.toBeInTheDocument())

    // The overrides card reloads, but a typed override that is not saved yet stays.
    await waitFor(() => expect(loads()).toBeGreaterThan(loadsBefore))
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(screen.getByLabelText(/Commission % for category 21K Half/i)).toHaveValue(7)
  })

  it('validates 0..100 commission defaults, hides Events tab, shows Photo % only for physical runs, and updates overrides', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url === '/api/admin/settings' && (!init || init.method !== 'PATCH')) {
        return new Response(JSON.stringify(settingsFixture), { status: 200 })
      }
      if (url === '/api/admin/settings' && init?.method === 'PATCH') {
        return new Response(JSON.stringify({ success: true, data: { updated: [] } }), { status: 200 })
      }
      if (url === '/api/admin/commissions' && (!init || init.method !== 'PATCH')) {
        return new Response(JSON.stringify(commissionsFixture), { status: 200 })
      }
      if (url === '/api/admin/commissions' && init?.method === 'PATCH') {
        return new Response(JSON.stringify({ success: true, updated: {} }), { status: 200 })
      }
      return new Response(JSON.stringify({ success: false }), { status: 404 })
    })
    vi.stubGlobal('fetch', fetchMock)

    render(<AdminSettingsPage />)

    await screen.findByLabelText(/Registration default \(%\)/i)
    expect(screen.queryByText(/Subscription pricing/i)).not.toBeInTheDocument()

    // Reject > 100% client-side
    fireEvent.change(screen.getByLabelText(/Registration default \(%\)/i), {
      target: { value: '120' },
    })
    fireEvent.click(screen.getByRole('button', { name: /Save commission defaults/i }))
    expect(h.toastError).toHaveBeenCalledWith('Registration commission must be between 0% and 100%')
    expect(fetchMock).not.toHaveBeenCalledWith(
      '/api/admin/settings',
      expect.objectContaining({ method: 'PATCH' }),
    )

    // Save valid defaults
    fireEvent.change(screen.getByLabelText(/Registration default \(%\)/i), {
      target: { value: '5.5' },
    })
    fireEvent.click(screen.getByRole('button', { name: /Save commission defaults/i }))
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/admin/settings',
        expect.objectContaining({
          method: 'PATCH',
          body: JSON.stringify({
            settings: {
              default_registration_fee_pct: 5.5,
              default_merch_fee_pct: 6,
              default_photo_fee_pct: 10,
            },
          }),
        }),
      )
    })

    // Events tab is removed, top event filter stays, and Categories is active by default
    await screen.findByText('21K Half')
    expect(screen.queryByRole('tab', { name: /^Events/i })).not.toBeInTheDocument()
    expect(screen.getByLabelText('Filter overrides by event')).toBeInTheDocument()

    // Physical category has Reg % and Photo %; virtual category has Reg % only
    const catRegInput = screen.getByLabelText(/Commission % for category 21K Half/i)
    const catPhotoInput = screen.getByLabelText(/Photo % for category 21K Half/i)
    expect(screen.getByLabelText(/Commission % for category 5K Virtual/i)).toBeInTheDocument()
    expect(screen.queryByLabelText(/Photo % for category 5K Virtual/i)).not.toBeInTheDocument()

    fireEvent.change(catRegInput, { target: { value: '3.25' } })
    fireEvent.change(catPhotoInput, { target: { value: '12' } })
    fireEvent.click(screen.getAllByRole('button', { name: /^Save$/i })[0])
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/admin/commissions',
        expect.objectContaining({
          method: 'PATCH',
          body: JSON.stringify({
            targetType: 'category',
            targetId: 'cat-1',
            platformFeePct: 3.25,
          }),
        }),
      )
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/admin/commissions',
        expect.objectContaining({
          method: 'PATCH',
          body: JSON.stringify({
            targetType: 'event',
            targetId: 'evt-1',
            photoFeePct: 12,
          }),
        }),
      )
    })

    // Switch to Merch tab and reset existing override
    activateTab(screen.getByRole('tab', { name: /Merch/i }))
    const resetBtn = await screen.findByRole('button', { name: /Reset override for Finisher Tee/i })
    fireEvent.click(resetBtn)
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/admin/commissions',
        expect.objectContaining({
          method: 'PATCH',
          body: JSON.stringify({
            targetType: 'merch',
            targetId: 'merch-1',
            platformFeePct: null,
          }),
        }),
      )
    })
  })

  it('resets category Reg % independently from event Photo % (UAT #4)', async () => {
    const fixture = {
      success: true,
      defaults: { registration: 5, merch: 6, photo: 5 },
      events: [
        {
          id: 'evt-1',
          name: 'Kuala Lumpur Run',
          eventType: 'physical',
          organizerId: 'org-1',
          organizerName: 'Pelikat Run Club',
          platformFeePct: null,
          photoFeePct: 12,
          effectiveRegistrationPct: 5,
          effectivePhotoPct: 12,
        },
      ],
      categories: [
        {
          id: 'cat-1',
          eventId: 'evt-1',
          eventName: 'Kuala Lumpur Run',
          eventType: 'physical',
          name: '5K Fun Run',
          price: 50,
          platformFeePct: 3,
          effectiveFeePct: 3,
          photoFeePct: 12,
          effectivePhotoPct: 12,
        },
        {
          id: 'cat-2',
          eventId: 'evt-1',
          eventName: 'Kuala Lumpur Run',
          eventType: 'physical',
          name: '10K Open',
          price: 80,
          platformFeePct: null,
          effectiveFeePct: 5,
          photoFeePct: 12,
          effectivePhotoPct: 12,
        },
      ],
      merchProducts: [],
    }
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url === '/api/admin/settings') {
        return new Response(JSON.stringify(settingsFixture), { status: 200 })
      }
      if (url === '/api/admin/commissions' && (!init || init.method !== 'PATCH')) {
        return new Response(JSON.stringify(fixture), { status: 200 })
      }
      if (url === '/api/admin/commissions' && init?.method === 'PATCH') {
        return new Response(JSON.stringify({ success: true, updated: {} }), { status: 200 })
      }
      return new Response(JSON.stringify({ success: false }), { status: 404 })
    })
    vi.stubGlobal('fetch', fetchMock)

    render(<AdminSettingsPage />)
    await screen.findByText('5K Fun Run')

    // Only cat-1 (has platformFeePct) gets a category reset button; cat-2 does not.
    const catResetBtn = screen.getByRole('button', { name: 'Reset override for 5K Fun Run' })
    expect(screen.queryByRole('button', { name: 'Reset override for 10K Open' })).not.toBeInTheDocument()

    // Resetting 5K Fun Run must ONLY clear category platformFeePct, never event photoFeePct.
    fireEvent.click(catResetBtn)
    await waitFor(() => {
      const patchCalls = fetchMock.mock.calls.filter(
        ([url, init]) => url === '/api/admin/commissions' && init?.method === 'PATCH',
      )
      expect(patchCalls).toHaveLength(1)
      expect(JSON.parse(String(patchCalls[0][1]?.body))).toEqual({
        targetType: 'category',
        targetId: 'cat-1',
        platformFeePct: null,
      })
    })

    // Wait until runPatches finishes reloading commissions and re-enables row controls.
    const photoResetBtns = screen.getAllByRole('button', {
      name: 'Reset photo override for Kuala Lumpur Run',
    })
    await waitFor(() => expect(photoResetBtns[0]).toBeEnabled())

    // Dedicated photo reset clears only event photoFeePct.
    fetchMock.mockClear()
    fireEvent.click(photoResetBtns[0])
    await waitFor(() => {
      const patchCalls = fetchMock.mock.calls.filter(
        ([url, init]) => url === '/api/admin/commissions' && init?.method === 'PATCH',
      )
      expect(patchCalls).toHaveLength(1)
      expect(JSON.parse(String(patchCalls[0][1]?.body))).toEqual({
        targetType: 'event',
        targetId: 'evt-1',
        photoFeePct: null,
      })
    })
    await waitFor(() => expect(photoResetBtns[0]).toBeEnabled())
  })
})

describe('Track 2 UI: Organizer Financial & Read-Only Commission Displays', () => {
  it('renders multi-stream Gross, Pelikat Commission (%), Net Organizer Payout, and Payout Batch Status/Transfer Reference', async () => {
    h.tables.payments = [
      {
        id: 'p1',
        order_type: 'registration',
        amount: 100,
        gross_amount: 100,
        fee_pct_applied: 5,
        platform_fee_amount: 5,
        net_organizer_amount: 95,
        settlement_status: 'disbursed',
        status: 'completed',
        created_at: '2026-12-01T10:00:00Z',
      },
      {
        id: 'p2',
        order_type: 'merch',
        amount: 50,
        gross_amount: 50,
        fee_pct_applied: 10,
        platform_fee_amount: 5,
        net_organizer_amount: 45,
        settlement_status: 'unsettled',
        status: 'completed',
        created_at: '2026-12-05T10:00:00Z',
      },
      {
        id: 'p3',
        order_type: 'photo_unlock',
        amount: 20,
        gross_amount: 20,
        fee_pct_applied: 15,
        platform_fee_amount: 3,
        net_organizer_amount: 17,
        settlement_status: 'unsettled',
        status: 'completed',
        created_at: '2026-12-06T10:00:00Z',
      },
    ]
    h.tables.payout_batches = [
      {
        id: 'b1',
        scope_type: 'event_registration',
        event_id: 'evt-1',
        period_closed_at: '2026-12-02T00:00:00Z',
        gross_total: 100,
        fee_total: 5,
        net_payout: 95,
        status: 'disbursed',
        disbursed_at: '2026-12-03T09:00:00Z',
        transfer_reference: 'DUITNOW-ORG-777',
        notes: null,
        created_at: '2026-12-02T01:00:00Z',
        events: { name: 'City 10K' },
      },
    ]

    const html = await toHtml(<OrganizerFinancialPage />)
    expect(html).toContain('RM 170.00') // total gross (100 + 50 + 20)
    expect(html).toContain('RM 13.00') // total commission (5 + 5 + 3)
    expect(html).toContain('RM 157.00') // total net payout (95 + 45 + 17)
    expect(html).toContain('Registrations')
    expect(html).toContain('Merchandise')
    expect(html).toContain('Photo sales')
    expect(html).toContain('DUITNOW-ORG-777')
    expect(html).toContain('City 10K')
    expect(html).toContain('Export report')
  })

  it('displays read-only effective commission % on organizer category cards', async () => {
    h.singleTables.events = { id: 'evt-1', name: 'City 10K', platform_fee_pct: 4 }
    h.singleTables.platform_settings = { value: 5 }
    h.tables.race_categories = [
      {
        id: 'c1',
        name: '10K Open',
        gender: 'Open',
        min_age: 18,
        max_age: 99,
        price: 80,
        max_slots: 500,
        bib_prefix: 'A',
        bib_start: 1,
        platform_fee_pct: null,
      },
      {
        id: 'c2',
        name: 'VIP Charity',
        gender: 'Open',
        min_age: 18,
        max_age: 99,
        price: 200,
        max_slots: 50,
        bib_prefix: 'V',
        bib_start: 1,
        platform_fee_pct: 7.5,
      },
    ]

    const html = await toHtml(
      <OrganizerEventCategoriesPage params={Promise.resolve({ id: 'evt-1' })} />,
    )
    expect(html).toContain('Pelikat commission')
    expect(html).toContain('4%')
    expect(html).toContain('7.5%')
    expect(html).toContain('(read-only)')
  })

  it('displays read-only effective commission % on organizer merch product cards', () => {
    render(
      <ProductGrid
        events={[{ id: 'evt-1', name: 'KL Run', event_date: '2026-12-01', status: 'published' }]}
        organizerId="org-1"
        defaultMerchFeePct={6}
        products={[
          {
            id: 'm1',
            event_id: 'evt-1',
            name: 'Default Fee Cap',
            description: null,
            price: 35,
            is_active: true,
            image_path: null,
            low_stock_threshold: 5,
            platform_fee_pct: null,
            order_deadline: '2026-12-01T15:59:59Z',
            fulfillment_mode: 'pickup',
            delivery_fee: 0,
            delivery_notes: null,
            merch_variants: [{ id: 'v1', size: 'M', color: null, stock: 10 }],
          },
          {
            id: 'm2',
            event_id: 'evt-1',
            name: 'Custom Fee Jacket',
            description: null,
            price: 120,
            is_active: true,
            image_path: null,
            low_stock_threshold: 5,
            platform_fee_pct: 8.5,
            order_deadline: '2026-12-01T15:59:59Z',
            fulfillment_mode: 'pickup',
            delivery_fee: 0,
            delivery_notes: null,
            merch_variants: [{ id: 'v2', size: 'L', color: null, stock: 5 }],
          },
        ]}
      />,
    )

    expect(screen.getByText(/Pelikat fee 6%/i)).toBeInTheDocument()
    expect(screen.getByText(/Pelikat fee 8\.5%/i)).toBeInTheDocument()
  })
})
