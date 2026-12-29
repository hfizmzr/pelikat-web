// Covers: Track 2 Admin API routes auth, validation, CSV formula safety, audit & Resend fallback

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const { createClient, supabaseAdmin, logAudit, fetchDjangoApi } = vi.hoisted(() => ({
  createClient: vi.fn(),
  supabaseAdmin: { from: vi.fn(), rpc: vi.fn() },
  logAudit: vi.fn(async () => ({ error: null })),
  fetchDjangoApi: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({ createClient }))
vi.mock('@/lib/supabase/service-role', () => ({ supabaseAdmin }))
vi.mock('@/lib/audit', () => ({ logAudit }))
vi.mock('@/lib/django', () => ({ fetchDjangoApi }))

const ADMIN_USER = { id: '11111111-1111-1111-1111-111111111111', app_metadata: { role: 'admin' } }
const RUNNER_USER = { id: '22222222-2222-2222-2222-222222222222', app_metadata: { role: 'runner' } }
const EVENT_ID = '33333333-3333-3333-3333-333333333333'
const BATCH_ID = '44444444-4444-4444-4444-444444444444'
const ORG_ID = '55555555-5555-5555-5555-555555555555'

const settingsEq = vi.fn(async () => ({ error: null, count: 1 }))
const settingsUpdate = vi.fn(() => ({ eq: settingsEq }))
const mockSsrSupabase = {
  auth: { getUser: vi.fn() },
  from: vi.fn(() => ({ update: settingsUpdate })),
}

import { PATCH as settingsPATCH } from '@/app/api/admin/settings/route'
import { GET as billingGET } from '@/app/api/admin/billing/route'
import { GET as commissionsGET, PATCH as commissionsPATCH } from '@/app/api/admin/commissions/route'
import { GET as payoutsGET, POST as payoutsPOST } from '@/app/api/admin/payouts/route'
import { POST as disbursePOST } from '@/app/api/admin/payouts/[id]/disburse/route'

function chain(result: unknown) {
  const promise = Promise.resolve(result)
  const proxy: Record<string, unknown> = {}
  for (const m of ['select', 'eq', 'neq', 'in', 'order', 'limit', 'range', 'gt', 'or', 'update']) {
    proxy[m] = vi.fn(() => proxy)
  }
  proxy.maybeSingle = vi.fn(async () => result)
  proxy.then = promise.then.bind(promise)
  return proxy
}

beforeEach(() => {
  vi.clearAllMocks()
  createClient.mockResolvedValue(mockSsrSupabase)
  mockSsrSupabase.auth.getUser.mockResolvedValue({ data: { user: ADMIN_USER } })
})

afterEach(() => {
  delete process.env.RESEND_API_KEY
  delete process.env.EMAILS_DISABLED
  vi.unstubAllGlobals()
})

describe('Security & Validation: /api/admin/settings commission pct keys', () => {
  it('validates 0..100 and rounds to 2dp', async () => {
    const res = await settingsPATCH(
      new Request('http://localhost/api/admin/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          settings: { default_registration_fee_pct: 6.789, default_photo_fee_pct: 12 },
        }),
      })
    )
    expect(res.status).toBe(200)
    expect(settingsUpdate.mock.calls[0][0].value).toBe(6.79)
    expect(settingsUpdate.mock.calls[1][0].value).toBe(12)
  })

  it('rejects out-of-range or non-numeric commission percentages', async () => {
    for (const bad of [-1, 100.5, 'abc', true, null]) {
      const res = await settingsPATCH(
        new Request('http://localhost/api/admin/settings', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ settings: { default_merch_fee_pct: bad } }),
        })
      )
      expect(res.status).toBe(400)
    }
    expect(settingsUpdate).not.toHaveBeenCalled()
  })
})

describe('Security & Totals: /api/admin/billing', () => {
  it('401s unauthenticated and 403s non-admin callers', async () => {
    mockSsrSupabase.auth.getUser.mockResolvedValueOnce({ data: { user: null } })
    expect((await billingGET()).status).toBe(401)

    mockSsrSupabase.auth.getUser.mockResolvedValueOnce({ data: { user: RUNNER_USER } })
    expect((await billingGET()).status).toBe(403)
  })

  it('aggregates Gross Volume, Commission Earned, Pending Payable, and Disbursed Payouts', async () => {
    let ledgerChain: Record<string, unknown> | null = null
    supabaseAdmin.from.mockImplementation((table: string) => {
      if (table === 'payments') {
        const selectMock = vi.fn((_cols: string, opts?: { head?: boolean }) => {
          if (opts?.head) return chain({ count: 2, error: null })
          ledgerChain = chain({
            data: [
              {
                id: 'p1',
                order_type: 'registration',
                organizer_id: ORG_ID,
                amount: 100,
                gross_amount: 100,
                fee_pct_applied: 5,
                platform_fee_amount: 5,
                net_organizer_amount: 95,
                settlement_status: 'unsettled',
                status: 'completed',
                created_at: '2026-12-10T01:00:00Z',
                organizers: { id: ORG_ID, name: 'Klub Lari' },
                registrations: { id: 'r1', bib_number: 'A001', events: { id: EVENT_ID, name: 'KL Run' } },
                merch_orders: null,
              },
              {
                id: 'p2',
                order_type: 'merch',
                organizer_id: ORG_ID,
                amount: 50,
                gross_amount: 50,
                fee_pct_applied: 10,
                platform_fee_amount: 5,
                net_organizer_amount: 45,
                settlement_status: 'disbursed',
                status: 'completed',
                created_at: '2026-12-09T01:00:00Z',
                organizers: { id: ORG_ID, name: 'Klub Lari' },
                registrations: null,
                merch_orders: { id: 'm1', order_number: 'PM-000001' },
              },
            ],
            error: null,
          })
          return ledgerChain
        })
        return { select: selectMock }
      }
      if (table === 'payout_batches') {
        return chain({
          data: [
            { id: BATCH_ID, status: 'ready', net_payout: 95 },
            { id: 'b-disbursed', status: 'disbursed', net_payout: 45 },
          ],
          error: null,
        })
      }
      throw new Error(`Unexpected table ${table}`)
    })

    const res = await billingGET()
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.summary).toMatchObject({
      rawGrossVolume: 150,
      rawCommissionEarned: 10,
      rawPendingPayoutsPayable: 95,
      rawDisbursedPayouts: 45,
      pendingCount: 2,
      readyBatchCount: 1,
    })
    expect(body.ledger).toHaveLength(2)
    expect(body.ledger[0].description).toBe('KL Run (BIB #A001)')
  })

  it('returns needsRefund alerts for duplicate and paid-after-cancel completed payments without changing rawGrossVolume', async () => {
    supabaseAdmin.from.mockImplementation((table: string) => {
      if (table === 'payments') {
        const selectMock = vi.fn((cols: string, opts?: { head?: boolean }) => {
          if (opts?.head) return chain({ count: 0, error: null })
          if (cols.includes('organizers:organizer_id')) {
            return chain({
              data: [
                {
                  id: 'p1',
                  order_type: 'registration',
                  organizer_id: ORG_ID,
                  amount: 50,
                  gross_amount: 50,
                  fee_pct_applied: 5,
                  platform_fee_amount: 2.5,
                  net_organizer_amount: 47.5,
                  settlement_status: 'unsettled',
                  status: 'completed',
                  created_at: '2026-12-10T01:00:00Z',
                  organizers: { id: ORG_ID, name: 'Klub Lari' },
                  registrations: { id: 'r1', bib_number: 'A001', events: { id: EVENT_ID, name: 'KL Run' } },
                  merch_orders: null,
                },
              ],
              error: null,
            })
          }
          if (cols.includes('refund_blocked_reason') && cols.includes('payment_rail') && !cols.includes('organizers:organizer_id')) {
            return chain({
              data: [
                {
                  id: 'p-dup',
                  order_type: 'registration',
                  provider_request_id: 'pr-dup-1',
                  payment_rail: 'fpx',
                  amount: 50,
                  refund_blocked_reason: null,
                  status: 'completed',
                  created_at: '2026-12-10T02:00:00Z',
                },
                {
                  id: 'p-merch-late',
                  order_type: 'merch_checkout',
                  provider_request_id: 'pr-merch-1',
                  payment_rail: 'card',
                  amount: 40,
                  refund_blocked_reason: null,
                  status: 'completed',
                  created_at: '2026-12-10T03:00:00Z',
                },
              ],
              error: null,
            })
          }
          return chain({
            data: [
              {
                id: 'p1',
                order_type: 'registration',
                parent_payment_id: null,
                amount: 50,
                gross_amount: 50,
                platform_fee_amount: 2.5,
                net_organizer_amount: 47.5,
                refunded_amount: 0,
                settlement_status: 'unsettled',
                status: 'completed',
              },
            ],
            error: null,
          })
        })
        return { select: selectMock }
      }
      if (table === 'audit_log') {
        return chain({
          data: [
            {
              id: 'a1',
              action: 'payment_duplicate_detected',
              target_id: 'r1',
              metadata: { provider_request_id: 'pr-dup-1' },
              created_at: '2026-12-10T02:00:00Z',
            },
            {
              id: 'a2',
              action: 'merch_checkout_paid_after_cancel',
              target_id: 'chk-1',
              metadata: { provider_request_id: 'pr-merch-1' },
              created_at: '2026-12-10T03:00:00Z',
            },
          ],
          error: null,
        })
      }
      if (table === 'payout_batches') {
        return chain({ data: [], error: null })
      }
      throw new Error(`Unexpected table ${table}`)
    })

    const res = await billingGET()
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.summary.rawGrossVolume).toBe(50)
    expect(body.needsRefund).toHaveLength(2)
    expect(body.needsRefund[0]).toMatchObject({
      reason: 'duplicate_registration',
      providerRequestId: 'pr-dup-1',
      amount: 50,
    })
    expect(body.needsRefund[1]).toMatchObject({
      reason: 'merch_paid_after_cancel',
      providerRequestId: 'pr-merch-1',
      amount: 40,
    })
  })

  it('finds an unresolved merch refund across the 1000-row audit page boundary and retains page-1 alerts when page 2 fails', async () => {
    const manyAuditRows = Array.from({ length: 1005 }, (_, i) => ({
      id: `a-${String(i).padStart(4, '0')}`,
      action: 'merch_checkout_paid_after_cancel',
      target_id: `chk-${i}`,
      metadata: { provider_request_id: `pr-old-${i}` },
      created_at: '2026-12-10T03:00:00Z',
    }))
    const merchRow = {
      id: 'p-merch-1004',
      order_type: 'merch_checkout',
      provider_request_id: 'pr-old-1004',
      payment_rail: 'fpx',
      amount: 75,
      refund_blocked_reason: null,
      status: 'completed',
      created_at: '2026-12-10T04:00:00Z',
    }
    const page1MerchRow = {
      id: 'p-merch-0001',
      order_type: 'merch_checkout',
      provider_request_id: 'pr-old-1',
      payment_rail: 'fpx',
      amount: 30,
      refund_blocked_reason: null,
      status: 'completed',
      created_at: '2026-12-10T02:00:00Z',
    }

    const makeAuditBuilder = (failAfterFirstPage: boolean) => {
      let gtId: string | null = null
      let limitN = 1000
      const b: Record<string, unknown> = {}
      b.select = () => b
      b.in = () => b
      b.order = () => b
      b.gt = (_col: string, val: string) => {
        gtId = val
        return b
      }
      b.limit = (n: number) => {
        limitN = n
        return b
      }
      b.then = (resolve: (v: unknown) => void, reject: (v: unknown) => void) => {
        if (failAfterFirstPage && gtId !== null) {
          return Promise.resolve({ data: null, error: { message: 'audit page 2 down' } }).then(resolve, reject)
        }
        const filtered = gtId ? manyAuditRows.filter((r) => r.id > gtId!) : manyAuditRows
        return Promise.resolve({ data: filtered.slice(0, limitN), error: null }).then(resolve, reject)
      }
      return b
    }

    const makePaymentsMock = (alertRows: typeof merchRow[]) => ({
      select: vi.fn((cols: string, opts?: { head?: boolean }) => {
        if (opts?.head) return chain({ count: 0, error: null })
        if (cols.includes('organizers:organizer_id')) return chain({ data: [], error: null })
        if (cols.includes('refund_blocked_reason') && cols.includes('payment_rail')) {
          let prFilter: string[] | null = null
          let isRegFallback = false
          const b: Record<string, unknown> = {}
          b.in = (col: string, vals: string[]) => {
            if (col === 'provider_request_id') prFilter = vals
            return b
          }
          b.eq = (col: string, val: string) => {
            if (col === 'order_type' && val === 'registration') isRegFallback = true
            return b
          }
          b.order = () => b
          b.gt = () => b
          b.limit = () => b
          b.then = (resolve: (v: unknown) => void, reject: (v: unknown) => void) => {
            if (isRegFallback) {
              return Promise.resolve({ data: [], error: null }).then(resolve, reject)
            }
            const matched = prFilter
              ? alertRows.filter((r) => prFilter!.includes(r.provider_request_id))
              : []
            return Promise.resolve({ data: matched, error: null }).then(resolve, reject)
          }
          return b
        }
        return chain({ data: [], error: null })
      }),
    })

    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    supabaseAdmin.from.mockImplementation((table: string) => {
      if (table === 'payments') return makePaymentsMock([merchRow])
      if (table === 'audit_log') return makeAuditBuilder(false)
      if (table === 'payout_batches') return chain({ data: [], error: null })
      throw new Error(`Unexpected table ${table}`)
    })

    const res = await billingGET()
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.needsRefund).toHaveLength(1)
    expect(body.needsRefund[0]).toMatchObject({
      reason: 'merch_paid_after_cancel',
      providerRequestId: 'pr-old-1004',
    })

    // Partial failure: page 2 of audit_log fails after page 1 succeeded; page-1 alert must remain.
    supabaseAdmin.from.mockImplementation((table: string) => {
      if (table === 'payments') return makePaymentsMock([page1MerchRow])
      if (table === 'audit_log') return makeAuditBuilder(true)
      if (table === 'payout_batches') return chain({ data: [], error: null })
      throw new Error(`Unexpected table ${table}`)
    })
    const resErr = await billingGET()
    expect(resErr.status).toBe(200)
    const bodyErr = await resErr.json()
    expect(bodyErr.needsRefund).toHaveLength(1)
    expect(bodyErr.needsRefund[0]).toMatchObject({
      reason: 'merch_paid_after_cancel',
      providerRequestId: 'pr-old-1',
    })
    expect(errSpy).toHaveBeenCalledWith(
      'Failed to query audit_log for needsRefund alerts:',
      'audit page 2 down'
    )
    errSpy.mockRestore()
  })

  it('excludes merch_checkout parents when children exist but includes unsplit captures once', async () => {
    supabaseAdmin.from.mockImplementation((table: string) => {
      if (table === 'payments') {
        const selectMock = vi.fn((_cols: string, opts?: { head?: boolean }) => {
          if (opts?.head) return chain({ count: 0, error: null })
          return chain({
            data: [
              {
                id: 'parent-split',
                order_type: 'merch_checkout',
                parent_payment_id: null,
                organizer_id: null,
                amount: 100,
                gross_amount: 100,
                fee_pct_applied: 0,
                platform_fee_amount: 0,
                net_organizer_amount: 0,
                settlement_status: 'not_applicable',
                status: 'completed',
                created_at: '2026-12-10T01:00:00Z',
                organizers: null,
                registrations: null,
                merch_orders: null,
              },
              {
                id: 'child-1',
                order_type: 'merch',
                parent_payment_id: 'parent-split',
                organizer_id: ORG_ID,
                amount: 100,
                gross_amount: 100,
                fee_pct_applied: 10,
                platform_fee_amount: 10,
                net_organizer_amount: 90,
                settlement_status: 'unsettled',
                status: 'completed',
                created_at: '2026-12-10T01:00:01Z',
                organizers: { id: ORG_ID, name: 'Klub Lari' },
                registrations: null,
                merch_orders: { id: 'm1', order_number: 'PM-1' },
              },
              {
                id: 'parent-unsplit',
                order_type: 'merch_checkout',
                parent_payment_id: null,
                organizer_id: null,
                amount: 40,
                gross_amount: 40,
                fee_pct_applied: 0,
                platform_fee_amount: 0,
                net_organizer_amount: 0,
                settlement_status: 'unsettled',
                status: 'completed',
                created_at: '2026-12-10T02:00:00Z',
                organizers: null,
                registrations: null,
                merch_orders: null,
              },
            ],
            error: null,
          })
        })
        return { select: selectMock }
      }
      if (table === 'payout_batches') {
        return chain({ data: [], error: null })
      }
      throw new Error(`Unexpected table ${table}`)
    })

    const res = await billingGET()
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.summary).toMatchObject({
      rawGrossVolume: 140,
      rawCommissionEarned: 10,
      rawPendingPayoutsPayable: 90,
    })
    expect(body.ledger.map((r: { id: string }) => r.id)).toEqual(['child-1', 'parent-unsplit'])
  })

  it('includes retained net/fee from partially_refunded payments in billing totals', async () => {
    supabaseAdmin.from.mockImplementation((table: string) => {
      if (table === 'payments') {
        const selectMock = vi.fn((_cols: string, opts?: { head?: boolean }) => {
          if (opts?.head) return chain({ count: 0, error: null })
          return chain({
            data: [
              {
                id: 'p-part',
                order_type: 'registration',
                organizer_id: ORG_ID,
                amount: 100,
                gross_amount: 100,
                refunded_amount: 40,
                fee_pct_applied: 10,
                platform_fee_amount: 10,
                net_organizer_amount: 90,
                settlement_status: 'unsettled',
                status: 'partially_refunded',
                created_at: '2026-12-10T01:00:00Z',
                organizers: { id: ORG_ID, name: 'Klub Lari' },
                registrations: null,
                merch_orders: null,
              },
            ],
            error: null,
          })
        })
        return { select: selectMock }
      }
      if (table === 'payout_batches') {
        return chain({ data: [{ id: 'b-disbursed', status: 'disbursed', net_payout: 45 }], error: null })
      }
      throw new Error(`Unexpected table ${table}`)
    })

    const res = await billingGET()
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.summary).toMatchObject({
      rawGrossVolume: 60,
      rawCommissionEarned: 6,
      rawPendingPayoutsPayable: 0,
      rawDisbursedPayouts: 45,
    })
  })
})

describe('Security & Validation: /api/admin/commissions', () => {
  it('403s non-admin on GET and PATCH', async () => {
    mockSsrSupabase.auth.getUser.mockResolvedValue({ data: { user: RUNNER_USER } })
    expect((await commissionsGET(new Request('http://localhost/api/admin/commissions'))).status).toBe(403)
    expect(
      (
        await commissionsPATCH(
          new Request('http://localhost/api/admin/commissions', {
            method: 'PATCH',
            body: JSON.stringify({ targetType: 'event', targetId: EVENT_ID, platformFeePct: 4 }),
          })
        )
      ).status
    ).toBe(403)
  })

  it('rejects photoFeePct on non-event targets and updates valid event override with audit', async () => {
    const badRes = await commissionsPATCH(
      new Request('http://localhost/api/admin/commissions', {
        method: 'PATCH',
        body: JSON.stringify({ targetType: 'category', targetId: EVENT_ID, photoFeePct: 5 }),
      })
    )
    expect(badRes.status).toBe(400)

    supabaseAdmin.from.mockReturnValue(chain({ data: { id: EVENT_ID }, error: null }))
    const okRes = await commissionsPATCH(
      new Request('http://localhost/api/admin/commissions', {
        method: 'PATCH',
        body: JSON.stringify({ targetType: 'event', targetId: EVENT_ID, platformFeePct: 4.5, photoFeePct: null }),
      })
    )
    expect(okRes.status).toBe(200)
    const body = await okRes.json()
    expect(body.updated).toEqual({
      targetType: 'event',
      targetId: EVENT_ID,
      platformFeePct: 4.5,
      photoFeePct: null,
    })
    expect(logAudit).toHaveBeenCalledWith(mockSsrSupabase, 'commission_rate_updated', EVENT_ID, {
      target_type: 'event',
      platform_fee_pct: 4.5,
      photo_fee_pct: null,
    })
  })

  it('returns eventType and suppresses photo commission fields on virtual events while allowing physical photo overrides', async () => {
    supabaseAdmin.from.mockImplementation((table: string) => {
      if (table === 'platform_settings') {
        return chain({
          data: [
            { key: 'default_registration_fee_pct', value: 5 },
            { key: 'default_merch_fee_pct', value: 6 },
            { key: 'default_photo_fee_pct', value: 10 },
          ],
          error: null,
        })
      }
      if (table === 'events') {
        return chain({
          data: [
            {
              id: EVENT_ID,
              name: 'KL Physical Run',
              event_type: 'physical',
              organizer_id: ORG_ID,
              platform_fee_pct: 4,
              photo_fee_pct: 12,
              organizers: { id: ORG_ID, name: 'Klub Lari' },
            },
            {
              id: '66666666-6666-6666-6666-666666666666',
              name: 'Virtual 5K',
              event_type: 'virtual',
              organizer_id: ORG_ID,
              platform_fee_pct: null,
              photo_fee_pct: 9,
              organizers: { id: ORG_ID, name: 'Klub Lari' },
            },
          ],
          error: null,
        })
      }
      if (table === 'race_categories') {
        return chain({
          data: [
            {
              id: 'cat-phys',
              event_id: EVENT_ID,
              organizer_id: ORG_ID,
              name: '10K',
              price: 80,
              platform_fee_pct: null,
              events: {
                id: EVENT_ID,
                name: 'KL Physical Run',
                event_type: 'physical',
                platform_fee_pct: 4,
                photo_fee_pct: 12,
              },
            },
            {
              id: 'cat-virt',
              event_id: '66666666-6666-6666-6666-666666666666',
              organizer_id: ORG_ID,
              name: '5K Virtual',
              price: 45,
              platform_fee_pct: null,
              events: {
                id: '66666666-6666-6666-6666-666666666666',
                name: 'Virtual 5K',
                event_type: 'virtual',
                platform_fee_pct: null,
                photo_fee_pct: 9,
              },
            },
          ],
          error: null,
        })
      }
      if (table === 'merch_products') {
        return chain({ data: [], error: null })
      }
      throw new Error(`Unexpected table ${table}`)
    })

    const getRes = await commissionsGET(new Request('http://localhost/api/admin/commissions'))
    expect(getRes.status).toBe(200)
    const getBody = await getRes.json()
    expect(getBody.events[0]).toMatchObject({
      eventType: 'physical',
      photoFeePct: 12,
      effectivePhotoPct: 12,
    })
    expect(getBody.events[1]).toMatchObject({
      eventType: 'virtual',
      photoFeePct: null,
      effectivePhotoPct: null,
    })
    expect(getBody.categories[0]).toMatchObject({
      eventType: 'physical',
      photoFeePct: 12,
      effectivePhotoPct: 12,
    })
    expect(getBody.categories[1]).toMatchObject({
      eventType: 'virtual',
      photoFeePct: null,
      effectivePhotoPct: null,
    })

    supabaseAdmin.from.mockReturnValue(chain({ data: { id: EVENT_ID, event_type: 'virtual' }, error: null }))
    const virtualPatchRes = await commissionsPATCH(
      new Request('http://localhost/api/admin/commissions', {
        method: 'PATCH',
        body: JSON.stringify({ targetType: 'event', targetId: EVENT_ID, photoFeePct: 10 }),
      })
    )
    expect(virtualPatchRes.status).toBe(400)
  })
})

describe('Security & Behavior: /api/admin/payouts & /disburse', () => {
  it('exports formula-safe bulk settlement CSV on GET ?format=csv', async () => {
    supabaseAdmin.from.mockReturnValue(
      chain({
        data: [
          {
            id: BATCH_ID,
            organizer_id: ORG_ID,
            scope_type: 'event_registration',
            event_id: EVENT_ID,
            period_closed_at: '2026-12-01T00:00:00Z',
            gross_total: 100,
            fee_total: 5,
            net_payout: 95,
            status: 'ready',
            disbursed_at: null,
            disbursed_by: null,
            transfer_reference: null,
            notes: null,
            created_at: '2026-12-02T00:00:00Z',
            organizers: { name: '=EVIL()', contact_email: 'org@test.com', bank_name: 'Maybank' },
            events: { id: EVENT_ID, name: 'KL Run' },
            payout_items: [{ id: 'i1' }],
          },
        ],
        error: null,
      })
    )

    const res = await payoutsGET(new Request('http://localhost/api/admin/payouts?format=csv'))
    expect(res.status).toBe(200)
    expect(res.headers.get('Content-Type')).toContain('text/csv')
    expect(res.headers.get('Cache-Control')).toBe('no-store')
    const csv = await res.text()
    expect(csv).toContain('"Bank Account Number"')
    expect(csv).toContain("\"'=EVIL()\"")
    expect(csv).toContain('"95"')
    expect(fetchDjangoApi).not.toHaveBeenCalled()
    expect(logAudit).toHaveBeenCalledWith(mockSsrSupabase, 'payout_csv_exported', undefined, {
      status: 'ready',
      export_source: 'get_csv',
      batch_count: 1,
      batch_ids: [BATCH_ID],
      decrypted_count: 0,
    })
  })

  it('batch-decrypts bank account numbers only for CSV export, preserves leading zeros, audits, and omits from JSON list', async () => {
    const encrypted = '{"ver":2,"iv":"aa","ct":"bb","tag":"cc"}'
    const rows = [
      {
        id: BATCH_ID,
        organizer_id: ORG_ID,
        scope_type: 'event_registration',
        event_id: EVENT_ID,
        period_closed_at: '2026-12-01T00:00:00Z',
        gross_total: 100,
        fee_total: 5,
        net_payout: 95,
        status: 'ready',
        disbursed_at: null,
        disbursed_by: null,
        transfer_reference: null,
        notes: null,
        created_at: '2026-12-02T00:00:00Z',
        organizers: {
          name: 'Klub Lari',
          contact_email: 'org@test.com',
          bank_name: 'Maybank',
          bank_account_holder: 'Klub Lari Sdn Bhd',
          bank_account_no_encrypted: encrypted,
        },
        events: { id: EVENT_ID, name: 'KL Run' },
        payout_items: [{ id: 'i1' }],
      },
      {
        id: '77777777-7777-7777-7777-777777777777',
        organizer_id: ORG_ID,
        scope_type: 'merch_deadline',
        event_id: EVENT_ID,
        period_closed_at: '2026-12-03T00:00:00Z',
        gross_total: 50,
        fee_total: 3,
        net_payout: 47,
        status: 'ready',
        disbursed_at: null,
        disbursed_by: null,
        transfer_reference: null,
        notes: null,
        created_at: '2026-12-04T00:00:00Z',
        organizers: {
          name: 'Klub Lari',
          contact_email: 'org@test.com',
          bank_name: 'Maybank',
          bank_account_holder: 'Klub Lari Sdn Bhd',
          bank_account_no_encrypted: encrypted,
        },
        events: { id: EVENT_ID, name: 'KL Run' },
        payout_items: [{ id: 'i2' }],
      },
    ]
    supabaseAdmin.from.mockReturnValue(chain({ data: rows, error: null }))
    fetchDjangoApi.mockResolvedValue({
      status: 'ok',
      results: [{ organizer_id: ORG_ID, account_number: '0012345678901234', error: null }],
    })

    // 1. JSON list endpoint must NEVER call decrypt or expose account numbers
    const jsonRes = await payoutsGET(new Request('http://localhost/api/admin/payouts?status=ready'))
    expect(jsonRes.status).toBe(200)
    const jsonText = await jsonRes.text()
    expect(jsonText).not.toContain('0012345678901234')
    expect(jsonText).not.toContain(encrypted)
    expect(jsonText).not.toContain('bankAccountNo')
    expect(jsonText).not.toContain('bankAccountNumber')
    expect(fetchDjangoApi).not.toHaveBeenCalled()

    // 2. POST export_csv calls decrypt once (deduped by organizer_id), prefixes apostrophe, and audits
    const csvRes = await payoutsPOST(
      new Request('http://localhost/api/admin/payouts', {
        method: 'POST',
        body: JSON.stringify({ action: 'export_csv', status: 'ready' }),
      })
    )
    expect(csvRes.status).toBe(200)
    expect(csvRes.headers.get('Cache-Control')).toBe('no-store')
    expect(fetchDjangoApi).toHaveBeenCalledTimes(1)
    expect(fetchDjangoApi).toHaveBeenCalledWith('/ai/documents/decrypt-bank', {
      method: 'POST',
      body: JSON.stringify({
        items: [{ organizer_id: ORG_ID, bank_account_no_encrypted: encrypted }],
      }),
    })
    const csv = await csvRes.text()
    expect(csv).toContain('"\'0012345678901234"')
    expect(csv).not.toContain(encrypted)
    expect(logAudit).toHaveBeenCalledWith(mockSsrSupabase, 'payout_csv_exported', undefined, {
      status: 'ready',
      export_source: 'post_export_csv',
      batch_count: 2,
      batch_ids: [BATCH_ID, '77777777-7777-7777-7777-777777777777'],
      decrypted_count: 1,
    })
    expect(JSON.stringify(logAudit.mock.calls)).not.toContain('0012345678901234')
    expect(JSON.stringify(logAudit.mock.calls)).not.toContain(encrypted)
  })

  it('fails closed with 502 on decrypt error and 500 on audit log failure', async () => {
    const encrypted = '{"ver":2,"iv":"aa","ct":"bb","tag":"cc"}'
    supabaseAdmin.from.mockReturnValue(
      chain({
        data: [
          {
            id: BATCH_ID,
            organizer_id: ORG_ID,
            scope_type: 'event_registration',
            event_id: EVENT_ID,
            period_closed_at: '2026-12-01T00:00:00Z',
            gross_total: 100,
            fee_total: 5,
            net_payout: 95,
            status: 'ready',
            disbursed_at: null,
            disbursed_by: null,
            transfer_reference: null,
            notes: null,
            created_at: '2026-12-02T00:00:00Z',
            organizers: { name: 'Klub Lari', bank_account_no_encrypted: encrypted },
            events: { id: EVENT_ID, name: 'KL Run' },
            payout_items: [{ id: 'i1' }],
          },
        ],
        error: null,
      })
    )

    fetchDjangoApi.mockRejectedValueOnce(new Error('Django down'))
    const decryptFailRes = await payoutsGET(new Request('http://localhost/api/admin/payouts?format=csv'))
    expect(decryptFailRes.status).toBe(502)
    expect(logAudit).not.toHaveBeenCalled()

    fetchDjangoApi.mockResolvedValueOnce({
      status: 'ok',
      results: [{ organizer_id: ORG_ID, account_number: '001234567890', error: null }],
    })
    logAudit.mockResolvedValueOnce({ error: { message: 'audit down' } })
    const auditFailRes = await payoutsGET(new Request('http://localhost/api/admin/payouts?format=csv'))
    expect(auditFailRes.status).toBe(500)
  })

  it('chunks decrypt-bank requests at 1000 unique organizers for CSV export', async () => {
    const encrypted = '{"ver":2,"iv":"aa","ct":"bb","tag":"cc"}'
    const makeRow = (n: number) => ({
      id: `batch-${n}`,
      organizer_id: `org-${n}`,
      scope_type: 'event_registration' as const,
      event_id: EVENT_ID,
      period_closed_at: '2026-12-01T00:00:00Z',
      gross_total: 100,
      fee_total: 5,
      net_payout: 95,
      status: 'ready' as const,
      disbursed_at: null,
      disbursed_by: null,
      transfer_reference: null,
      notes: null,
      created_at: '2026-12-02T00:00:00Z',
      organizers: { name: `Org ${n}`, bank_account_no_encrypted: encrypted },
      events: { id: EVENT_ID, name: 'KL Run' },
      payout_items: [{ id: `i-${n}` }],
    })
    const firstPage = Array.from({ length: 1000 }, (_, i) => makeRow(i))
    const secondPage = [makeRow(1000)]

    supabaseAdmin.from
      .mockReturnValueOnce(chain({ data: firstPage, error: null }))
      .mockReturnValueOnce(chain({ data: secondPage, error: null }))

    fetchDjangoApi
      .mockResolvedValueOnce({
        results: [{ organizer_id: 'org-0', account_number: '0000000001', error: null }],
      })
      .mockResolvedValueOnce({
        results: [{ organizer_id: 'org-1000', account_number: '0000001001', error: null }],
      })

    const res = await payoutsGET(new Request('http://localhost/api/admin/payouts?format=csv'))
    expect(res.status).toBe(200)
    expect(fetchDjangoApi).toHaveBeenCalledTimes(2)
    expect(JSON.parse(fetchDjangoApi.mock.calls[0][1].body).items).toHaveLength(1000)
    expect(JSON.parse(fetchDjangoApi.mock.calls[1][1].body).items).toHaveLength(1)
    const csv = await res.text()
    expect(csv).toContain('"\'0000000001"')
    expect(csv).toContain('"\'0000001001"')
  })

  it('generates ready payout batches via RPC on POST', async () => {
    supabaseAdmin.rpc.mockResolvedValue({ data: [{ id: BATCH_ID }], error: null })
    supabaseAdmin.from.mockReturnValue(
      chain({
        data: [
          {
            id: BATCH_ID,
            organizer_id: ORG_ID,
            scope_type: 'event_registration',
            event_id: EVENT_ID,
            period_closed_at: '2026-12-01T00:00:00Z',
            gross_total: 100,
            fee_total: 5,
            net_payout: 95,
            status: 'ready',
            disbursed_at: null,
            disbursed_by: null,
            transfer_reference: null,
            notes: null,
            created_at: '2026-12-02T00:00:00Z',
            organizers: { name: 'Klub Lari', contact_email: 'org@test.com' },
            events: { id: EVENT_ID, name: 'KL Run' },
            payout_items: [{ id: 'i1' }],
          },
        ],
        error: null,
      })
    )

    const res = await payoutsPOST(
      new Request('http://localhost/api/admin/payouts', {
        method: 'POST',
        body: JSON.stringify({ action: 'generate' }),
      })
    )
    expect(res.status).toBe(200)
    expect(supabaseAdmin.rpc).toHaveBeenCalledWith('generate_ready_payouts')
    const body = await res.json()
    expect(body.createdCount).toBe(1)
  })

  it('returns 200 with hydrateWarning if batch hydration fails after generate RPC succeeds', async () => {
    supabaseAdmin.rpc.mockResolvedValue({ data: [{ id: BATCH_ID }], error: null })
    supabaseAdmin.from.mockReturnValue(chain({ data: null, error: { message: 'timeout' } }))

    const res = await payoutsPOST(
      new Request('http://localhost/api/admin/payouts', {
        method: 'POST',
        body: JSON.stringify({ action: 'generate' }),
      })
    )
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body).toMatchObject({
      success: true,
      createdCount: 1,
      batches: [],
      hydrateWarning: 'timeout',
    })
  })

  it('disburses batch, writes audit_log, and degrades gracefully without RESEND_API_KEY', async () => {
    supabaseAdmin.rpc.mockResolvedValue({
      data: {
        id: BATCH_ID,
        organizer_id: ORG_ID,
        scope_type: 'event_registration',
        event_id: EVENT_ID,
        gross_total: 100,
        fee_total: 5,
        net_payout: 95,
        status: 'disbursed',
        transfer_reference: 'REF-123',
        notes: 'Paid',
        disbursed_at: '2026-12-10T06:00:00Z',
        disbursed_by: ADMIN_USER.id,
      },
      error: null,
    })
    supabaseAdmin.from.mockReturnValue(
      chain({ data: { name: 'Klub Lari', contact_email: 'org@test.com' }, error: null })
    )

    const res = await disbursePOST(
      new Request(`http://localhost/api/admin/payouts/${BATCH_ID}/disburse`, {
        method: 'POST',
        body: JSON.stringify({ transferReference: 'REF-123', notes: 'Paid' }),
      }),
      { params: Promise.resolve({ id: BATCH_ID }) }
    )
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.batch.status).toBe('disbursed')
    expect(body.emailStatus).toBe('skipped')
    expect(supabaseAdmin.rpc).toHaveBeenCalledWith('disburse_payout_batch', {
      p_batch_id: BATCH_ID,
      p_transfer_ref: 'REF-123',
      p_notes: 'Paid',
      p_disbursed_by: ADMIN_USER.id,
    })
  })

  it('sends Resend payout statement email when RESEND_API_KEY is configured', async () => {
    process.env.RESEND_API_KEY = 're_test_123'
    const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    supabaseAdmin.rpc.mockResolvedValue({
      data: {
        id: BATCH_ID,
        organizer_id: ORG_ID,
        scope_type: 'event_registration',
        event_id: EVENT_ID,
        gross_total: 100,
        fee_total: 5,
        net_payout: 95,
        status: 'disbursed',
        transfer_reference: 'REF-456',
        notes: null,
        disbursed_at: '2026-12-10T06:00:00Z',
        disbursed_by: ADMIN_USER.id,
      },
      error: null,
    })
    supabaseAdmin.from.mockReturnValue(
      chain({ data: { name: 'Klub Lari', contact_email: 'org@test.com' }, error: null })
    )

    const res = await disbursePOST(
      new Request(`http://localhost/api/admin/payouts/${BATCH_ID}/disburse`, {
        method: 'POST',
        body: JSON.stringify({ transferReference: 'REF-456' }),
      }),
      { params: Promise.resolve({ id: BATCH_ID }) }
    )
    expect(res.status).toBe(200)
    expect((await res.json()).emailStatus).toBe('sent')
    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.resend.com/emails',
      expect.objectContaining({ method: 'POST' })
    )
  })
})
