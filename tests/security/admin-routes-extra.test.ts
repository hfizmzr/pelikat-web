import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'

const { createClient, supabaseAdmin, logAudit } = vi.hoisted(() => ({
  createClient: vi.fn(),
  supabaseAdmin: {
    from: vi.fn(),
    storage: {
      listBuckets: vi.fn(),
      from: vi.fn(),
    },
  },
  logAudit: vi.fn(async () => ({ error: null })),
}))

vi.mock('@/lib/supabase/server', () => ({ createClient }))
vi.mock('@/lib/supabase/service-role', () => ({ supabaseAdmin }))
vi.mock('@/lib/audit', () => ({ logAudit }))

import {
  GET as registrationsGET,
  PATCH as registrationsPATCH,
} from '@/app/api/admin/registrations/route'
import { GET as securityGET } from '@/app/api/admin/security/route'
import { GET as telemetryGET } from '@/app/api/admin/telemetry/route'
import { GET as healthGET } from '@/app/api/admin/health/route'
import { GET as storageGET } from '@/app/api/admin/storage/route'
import { POST as leaderboardCsvPOST } from '@/app/api/leaderboard/csv/route'

const adminUser = {
  id: 'admin-1',
  email: 'admin@pelikat.com',
  app_metadata: { role: 'admin' },
  user_metadata: { full_name: 'Admin User' },
}

const runnerUser = {
  id: 'runner-1',
  email: 'runner@pelikat.com',
  app_metadata: { role: 'runner' },
}

function makeChain(result: unknown) {
  const chain: Record<string, unknown> = {}
  const methods = ['select', 'eq', 'in', 'ilike', 'order', 'range', 'limit', 'update']
  for (const method of methods) {
    chain[method] = vi.fn(() => chain)
  }
  chain.single = vi.fn(async () => result)
  chain.maybeSingle = vi.fn(async () => result)
  chain.then = (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) =>
    Promise.resolve(result).then(resolve, reject)
  return chain
}

const mockSupabase = {
  auth: {
    getUser: vi.fn(),
  },
  from: vi.fn(),
}

const originalResendKey = process.env.RESEND_API_KEY

beforeEach(() => {
  vi.clearAllMocks()
  createClient.mockResolvedValue(mockSupabase)
  mockSupabase.auth.getUser.mockResolvedValue({ data: { user: adminUser }, error: null })
  process.env.RESEND_API_KEY = 're_test_key'
})

afterEach(() => {
  if (originalResendKey === undefined) {
    delete process.env.RESEND_API_KEY
  } else {
    process.env.RESEND_API_KEY = originalResendKey
  }
})

describe('Security: /api/admin/registrations', () => {
  it('GET returns 401 when unauthenticated', async () => {
    mockSupabase.auth.getUser.mockResolvedValueOnce({ data: { user: null }, error: null })
    const res = await registrationsGET(new NextRequest('http://localhost/api/admin/registrations'))
    expect(res.status).toBe(401)
    expect(supabaseAdmin.from).not.toHaveBeenCalled()
  })

  it('GET returns 403 for non-admin caller', async () => {
    mockSupabase.auth.getUser.mockResolvedValueOnce({ data: { user: runnerUser }, error: null })
    const res = await registrationsGET(new NextRequest('http://localhost/api/admin/registrations'))
    expect(res.status).toBe(403)
    expect(supabaseAdmin.from).not.toHaveBeenCalled()
  })

  it('GET returns 200 with filtered registrations, pagination, metrics, and events', async () => {
    const regRows = [{ id: 'reg-1', bib_number: 'A101', payment_status: 'paid', checked_in: true }]
    const eventsRows = [{ id: 'evt-1', name: 'KL Marathon' }]
    let regCallIdx = 0
    let dataChain: Record<string, unknown> | null = null

    supabaseAdmin.from.mockImplementation((table: string) => {
      if (table === 'events') return makeChain({ data: eventsRows, error: null })
      regCallIdx += 1
      if (regCallIdx === 1) return makeChain({ count: 10 })
      if (regCallIdx === 2) return makeChain({ count: 7 })
      if (regCallIdx === 3) return makeChain({ count: 4 })
      if (regCallIdx === 4) return makeChain({ count: 3 })
      dataChain = makeChain({ data: regRows, count: 1, error: null })
      return dataChain
    })

    const req = new NextRequest(
      'http://localhost/api/admin/registrations?event_id=evt-1&payment_status=paid&checked_in=true&search=A10&page=2&limit=5'
    )
    const res = await registrationsGET(req)
    expect(res.status).toBe(200)
    const body = await res.json()

    expect(body).toEqual({
      success: true,
      data: regRows,
      pagination: { page: 2, limit: 5, totalCount: 1, totalPages: 1 },
      metrics: { total: 10, paid: 7, checkedIn: 4, pending: 3 },
      events: eventsRows,
    })

    expect(dataChain).not.toBeNull()
    expect(dataChain!.eq).toHaveBeenCalledWith('event_id', 'evt-1')
    expect(dataChain!.eq).toHaveBeenCalledWith('payment_status', 'paid')
    expect(dataChain!.eq).toHaveBeenCalledWith('checked_in', true)
    expect(dataChain!.ilike).toHaveBeenCalledWith('bib_number', '%A10%')
    expect(dataChain!.range).toHaveBeenCalledWith(5, 9)
  })

  it('GET applies checked_in=false filter and returns 500 on query error', async () => {
    let regCallIdx = 0
    let dataChain: Record<string, unknown> | null = null

    supabaseAdmin.from.mockImplementation((table: string) => {
      if (table === 'events') return makeChain({ data: [], error: null })
      regCallIdx += 1
      if (regCallIdx <= 4) return makeChain({ count: 0 })
      dataChain = makeChain({ data: null, count: null, error: { message: 'db boom' } })
      return dataChain
    })

    const req = new NextRequest('http://localhost/api/admin/registrations?checked_in=false')
    const res = await registrationsGET(req)
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ success: false, error: 'db boom' })
    expect(dataChain!.eq).toHaveBeenCalledWith('checked_in', false)
  })

  it('PATCH returns 401 when unauthenticated and 403 for non-admin', async () => {
    mockSupabase.auth.getUser.mockResolvedValueOnce({ data: { user: null }, error: null })
    const unauth = await registrationsPATCH(
      new NextRequest('http://localhost/api/admin/registrations', {
        method: 'PATCH',
        body: JSON.stringify({ id: 'reg-1' }),
      })
    )
    expect(unauth.status).toBe(401)

    mockSupabase.auth.getUser.mockResolvedValueOnce({ data: { user: runnerUser }, error: null })
    const forbidden = await registrationsPATCH(
      new NextRequest('http://localhost/api/admin/registrations', {
        method: 'PATCH',
        body: JSON.stringify({ id: 'reg-1' }),
      })
    )
    expect(forbidden.status).toBe(403)
  })

  it('PATCH returns 400 when registration id is missing', async () => {
    const res = await registrationsPATCH(
      new NextRequest('http://localhost/api/admin/registrations', {
        method: 'PATCH',
        body: JSON.stringify({ bib_number: 'B202' }),
      })
    )
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ success: false, error: 'Missing registration id' })
  })

  it('PATCH updates fields, writes audit log, and returns updated record', async () => {
    const previous = { id: 'reg-1', bib_number: 'A100', checked_in: false, payment_status: 'pending' }
    const updated = { id: 'reg-1', bib_number: 'A200', checked_in: true, payment_status: 'paid' }
    let callIdx = 0
    let updateChain: Record<string, unknown> | null = null

    supabaseAdmin.from.mockImplementation(() => {
      callIdx += 1
      if (callIdx === 1) return makeChain({ data: previous, error: null })
      updateChain = makeChain({ data: updated, error: null })
      return updateChain
    })

    const res = await registrationsPATCH(
      new NextRequest('http://localhost/api/admin/registrations', {
        method: 'PATCH',
        body: JSON.stringify({
          id: 'reg-1',
          bib_number: ' A200 ',
          checked_in: true,
          payment_status: 'paid',
        }),
      })
    )

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ success: true, data: updated })
    expect(updateChain!.update).toHaveBeenCalledWith(
      expect.objectContaining({
        bib_number: 'A200',
        checked_in: true,
        payment_status: 'paid',
        checked_in_at: expect.any(String),
      })
    )
    expect(logAudit).toHaveBeenCalledWith(
      supabaseAdmin,
      'admin_update_registration',
      'reg-1',
      expect.objectContaining({
        previous,
        updated_by: 'admin@pelikat.com',
      })
    )
  })

  it('PATCH clears checked_in_at when checked_in is false and handles DB error', async () => {
    let callIdx = 0
    let updateChain: Record<string, unknown> | null = null

    supabaseAdmin.from.mockImplementation(() => {
      callIdx += 1
      if (callIdx === 1) return makeChain({ data: { id: 'reg-1' }, error: null })
      updateChain = makeChain({ data: null, error: { message: 'update failed' } })
      return updateChain
    })

    const res = await registrationsPATCH(
      new NextRequest('http://localhost/api/admin/registrations', {
        method: 'PATCH',
        body: JSON.stringify({ id: 'reg-1', checked_in: false }),
      })
    )

    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ success: false, error: 'update failed' })
    expect(updateChain!.update).toHaveBeenCalledWith({
      checked_in: false,
      checked_in_at: null,
    })
    expect(logAudit).not.toHaveBeenCalled()
  })

  it('PATCH returns 500 on malformed JSON body', async () => {
    const res = await registrationsPATCH(
      new NextRequest('http://localhost/api/admin/registrations', {
        method: 'PATCH',
        body: '{invalid-json',
      })
    )
    expect(res.status).toBe(500)
    const body = await res.json()
    expect(body.success).toBe(false)
    expect(typeof body.error).toBe('string')
  })
})

describe('Security: /api/admin/security', () => {
  it('returns 401 when unauthenticated', async () => {
    mockSupabase.auth.getUser.mockResolvedValueOnce({ data: { user: null }, error: null })
    const res = await securityGET()
    expect(res.status).toBe(401)
  })

  it('returns 403 for non-admin', async () => {
    mockSupabase.auth.getUser.mockResolvedValueOnce({ data: { user: runnerUser }, error: null })
    const res = await securityGET()
    expect(res.status).toBe(403)
  })

  it('returns 200 with identity counts and PDPA consent rate', async () => {
    let runnerIdx = 0
    supabaseAdmin.from.mockImplementation((table: string) => {
      if (table === 'organizers') return makeChain({ count: 5 })
      if (table === 'runner_profiles') {
        runnerIdx += 1
        return makeChain({ count: runnerIdx === 1 ? 20 : 15 })
      }
      if (table === 'audit_log') return makeChain({ count: 42 })
      throw new Error(`Unexpected table: ${table}`)
    })

    const res = await securityGET()
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.success).toBe(true)
    expect(body.stats).toEqual({
      totalIdentities: 26,
      organizersCount: 5,
      runnersCount: 20,
      pdpaConsentRate: '75%',
      auditLogsCount: 42,
    })
    expect(body.iamRoles).toHaveLength(4)
    expect(body.policies).toHaveLength(6)
  })

  it('defaults PDPA consent rate to 100% when there are no runners', async () => {
    supabaseAdmin.from.mockImplementation(() => makeChain({ count: null }))

    const res = await securityGET()
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.stats).toEqual({
      totalIdentities: 1,
      organizersCount: 0,
      runnersCount: 0,
      pdpaConsentRate: '100%',
      auditLogsCount: 0,
    })
  })
})

describe('Security: /api/admin/telemetry', () => {
  it('returns 401 when unauthenticated', async () => {
    mockSupabase.auth.getUser.mockResolvedValueOnce({ data: { user: null }, error: null })
    const res = await telemetryGET()
    expect(res.status).toBe(401)
  })

  it('returns 403 for non-admin', async () => {
    mockSupabase.auth.getUser.mockResolvedValueOnce({ data: { user: runnerUser }, error: null })
    const res = await telemetryGET()
    expect(res.status).toBe(403)
  })

  it('returns 200 with all services operational when probes succeed and RESEND_API_KEY is set', async () => {
    supabaseAdmin.from.mockReturnValueOnce(makeChain({ error: null }))
    supabaseAdmin.storage.listBuckets.mockResolvedValueOnce({
      data: [{ name: 'avatars' }, { name: 'event-photos' }],
      error: null,
    })

    const res = await telemetryGET()
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.success).toBe(true)
    expect(body.metrics.totalNodes).toBe(6)
    expect(body.metrics.operationalCount).toBe(6)
    expect(body.metrics.degradedCount).toBe(0)
    expect(body.metrics.unhealthyCount).toBe(0)
    expect(body.metrics.storageBucketsCount).toBe(2)
  })

  it('reports degraded email and unhealthy probes when errors occur', async () => {
    delete process.env.RESEND_API_KEY
    mockSupabase.auth.getUser
      .mockResolvedValueOnce({ data: { user: adminUser }, error: null })
      .mockResolvedValueOnce({ data: { user: adminUser }, error: { message: 'auth timeout' } })
    supabaseAdmin.from.mockReturnValueOnce(makeChain({ error: { message: 'db down' } }))
    supabaseAdmin.storage.listBuckets.mockResolvedValueOnce({
      data: null,
      error: { message: 'storage down' },
    })

    const res = await telemetryGET()
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.metrics.unhealthyCount).toBe(3)
    expect(body.metrics.degradedCount).toBe(1)
    expect(body.metrics.storageBucketsCount).toBe(0)
    expect(body.services.find((s: { name: string }) => s.name.includes('PostgreSQL')).details).toBe('db down')
    expect(body.services.find((s: { name: string }) => s.name.includes('Auth Service')).details).toBe('auth timeout')
    expect(body.services.find((s: { name: string }) => s.name.includes('Resend')).status).toBe('degraded')
  })
})

describe('Security: /api/admin/health', () => {
  it('returns 401 when unauthenticated', async () => {
    mockSupabase.auth.getUser.mockResolvedValueOnce({ data: { user: null }, error: null })
    const res = await healthGET()
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ error: 'Unauthorized' })
  })

  it('returns 403 for non-admin and spoofed user_metadata role', async () => {
    mockSupabase.auth.getUser.mockResolvedValueOnce({ data: { user: runnerUser }, error: null })
    expect((await healthGET()).status).toBe(403)

    mockSupabase.auth.getUser.mockResolvedValueOnce({
      data: { user: { id: 'spoof-1', app_metadata: {}, user_metadata: { role: 'admin' } } },
      error: null,
    })
    expect((await healthGET()).status).toBe(403)
  })

  it('returns healthy when admin checks db, auth, and email config', async () => {
    mockSupabase.from.mockReturnValueOnce(makeChain({ error: null }))
    mockSupabase.auth.getUser.mockResolvedValueOnce({ data: { user: adminUser }, error: null })

    const res = await healthGET()
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.status).toBe('healthy')
    expect(body.checks.database.status).toBe('healthy')
    expect(body.checks.auth.status).toBe('healthy')
    expect(body.checks.email.status).toBe('healthy')
  })

  it('returns degraded when RESEND_API_KEY is missing', async () => {
    delete process.env.RESEND_API_KEY
    mockSupabase.from.mockReturnValueOnce(makeChain({ error: null }))
    mockSupabase.auth.getUser.mockResolvedValueOnce({ data: { user: adminUser }, error: null })

    const res = await healthGET()
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.status).toBe('degraded')
    expect(body.checks.email.status).toBe('degraded')
  })

  it('returns unhealthy when db or auth fails', async () => {
    mockSupabase.from.mockReturnValueOnce(makeChain({ error: { message: 'db unreachable' } }))
    mockSupabase.auth.getUser.mockResolvedValueOnce({ data: { user: adminUser }, error: { message: 'auth error' } })

    const res = await healthGET()
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.status).toBe('unhealthy')
    expect(body.checks.database).toEqual({ status: 'unhealthy', message: 'db unreachable' })
    expect(body.checks.auth).toEqual({ status: 'unhealthy', message: 'auth error' })
  })
})

describe('Security: /api/admin/storage', () => {
  it('returns 401 when unauthenticated', async () => {
    mockSupabase.auth.getUser.mockResolvedValueOnce({ data: { user: null }, error: null })
    const res = await storageGET()
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ error: 'Unauthorized' })
    expect(supabaseAdmin.storage.listBuckets).not.toHaveBeenCalled()
  })

  it('returns 403 for non-admin and spoofed user_metadata role', async () => {
    mockSupabase.auth.getUser.mockResolvedValueOnce({ data: { user: runnerUser }, error: null })
    expect((await storageGET()).status).toBe(403)

    mockSupabase.auth.getUser.mockResolvedValueOnce({
      data: { user: { id: 'spoof-2', app_metadata: {}, user_metadata: { role: 'admin' } } },
      error: null,
    })
    expect((await storageGET()).status).toBe(403)
    expect(supabaseAdmin.storage.listBuckets).not.toHaveBeenCalled()
  })

  it('returns 500 when listBuckets fails', async () => {
    mockSupabase.auth.getUser.mockResolvedValueOnce({ data: { user: adminUser }, error: null })
    supabaseAdmin.storage.listBuckets.mockResolvedValueOnce({
      data: null,
      error: { message: 'storage unavailable' },
    })

    const res = await storageGET()
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: 'storage unavailable' })
  })

  it('returns empty list when no buckets exist', async () => {
    mockSupabase.auth.getUser.mockResolvedValueOnce({ data: { user: adminUser }, error: null })
    supabaseAdmin.storage.listBuckets.mockResolvedValueOnce({ data: [], error: null })

    const res = await storageGET()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ buckets: [], totalSize: 0 })
  })

  it('aggregates file counts and estimated sizes per bucket for admin', async () => {
    mockSupabase.auth.getUser.mockResolvedValueOnce({ data: { user: adminUser }, error: null })
    supabaseAdmin.storage.listBuckets.mockResolvedValueOnce({
      data: [{ name: 'photos' }, { name: 'docs' }],
      error: null,
    })
    supabaseAdmin.storage.from.mockImplementation((bucket: string) => ({
      list: vi.fn(async () => ({
        data: bucket === 'photos' ? [{ name: '1.jpg' }, { name: '2.jpg' }, { name: '3.jpg' }] : null,
      })),
    }))

    const res = await storageGET()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      buckets: [
        { name: 'photos', size: 1500000, fileCount: 3 },
        { name: 'docs', size: 0, fileCount: 0 },
      ],
      totalSize: 1500000,
    })
  })
})

describe('Security: /api/leaderboard/csv', () => {
  it('returns 401 when unauthenticated', async () => {
    mockSupabase.auth.getUser.mockResolvedValueOnce({ data: { user: null }, error: null })
    const res = await leaderboardCsvPOST(
      new NextRequest('http://localhost/api/leaderboard/csv', {
        method: 'POST',
        body: JSON.stringify({ event_id: 'all', gender: 'all' }),
      })
    )
    expect(res.status).toBe(401)
  })

  it('exports filtered leaderboard rows with formula-safe CSV escaping', async () => {
    const queryChain = makeChain({
      data: [
        { rank: 1, full_name: '=CMD|\' /C calc\'!A0', total_km: 42.2, gender: 'M' },
        { rank: 2, full_name: 'Alice "Ace" Tan', total_km: 21.1, gender: '' },
        { rank: 3, full_name: '+SUM(A1)', total_km: 10, gender: 'F' },
      ],
    })
    mockSupabase.from.mockReturnValueOnce(queryChain)

    const res = await leaderboardCsvPOST(
      new NextRequest('http://localhost/api/leaderboard/csv', {
        method: 'POST',
        body: JSON.stringify({ event_id: 'evt-99', gender: 'M' }),
      })
    )

    expect(res.status).toBe(200)
    expect(res.headers.get('Content-Type')).toBe('text/csv')
    expect(res.headers.get('Content-Disposition')).toMatch(/^attachment; filename="leaderboard-\d{4}-\d{2}-\d{2}\.csv"$/)

    expect(queryChain.eq).toHaveBeenCalledWith('event_id', 'evt-99')
    expect(queryChain.eq).toHaveBeenCalledWith('gender', 'M')
    expect(queryChain.order).toHaveBeenCalledWith('rank', { ascending: true })

    const text = await res.text()
    expect(text).toBe(
      [
        '"Rank","Name","Total KM","Gender"',
        '"1","\'=CMD|\' /C calc\'!A0","42.2","M"',
        '"2","Alice ""Ace"" Tan","21.1",""',
        '"3","\'+SUM(A1)","10","F"',
        '',
      ].join('\n')
    )
  })

  it('omits event_id/gender filters when set to "all" and handles null data', async () => {
    const queryChain = makeChain({ data: null })
    mockSupabase.from.mockReturnValueOnce(queryChain)

    const res = await leaderboardCsvPOST(
      new NextRequest('http://localhost/api/leaderboard/csv', {
        method: 'POST',
        body: JSON.stringify({ event_id: 'all', gender: 'all' }),
      })
    )

    expect(res.status).toBe(200)
    expect(queryChain.eq).not.toHaveBeenCalled()
    expect(await res.text()).toBe('"Rank","Name","Total KM","Gender"\n')
  })
})
