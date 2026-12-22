// Covers: FR-23–FR-27 (UC06 REPC check-in, UC07 proxy collection), NFR10 — REPC check-in RPC
// Track 4 (migration 099): scanner-link auth on the same routes; collector,
// consent-code and audit writes moved into the check-in RPC.

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import path from 'node:path'

/**
 * REPC check-in contract tests (FR-23..FR-27):
 *  - POST /api/repc/check-in: staff QR scan → repc_check_in_with_merch RPC
 *    with the exact args (FR-23), duplicate check-in surfacing
 *    already_checked_in (FR-24). The audit row (FR-27) is written by
 *    repc_check_in_core in the same transaction (099), never by the route.
 *  - POST /api/repc/proxy-check-in: consent code + collector QR validation
 *    (FR-26); the collector's registration id goes to the RPC, which records
 *    collector + absent runner + timestamp and consumes the code (FR-27).
 *  - Scanner links: X-Scanner-Token → service-role scanner RPCs, scoped to
 *    the token's event; revoked/expired links answer 401 with link_status.
 *  - FR-25: shirt inventory decrement lives in SQL — pinned as migration text.
 */

const h = vi.hoisted(() => ({
  user: null as Record<string, unknown> | null,
  djangoVerify: null as Record<string, unknown> | null,
  djangoThrows: false,
  rpcCalls: [] as { client: 'session' | 'admin'; name: string; args: Record<string, unknown> }[],
  rpcError: null as { message: string; code?: string } | null,
  rpcRows: [] as Record<string, unknown>[],
  sessionRow: null as Record<string, unknown> | null,
  collector: null as unknown,
  absent: null as unknown,
  absentFallback: null as unknown,
  queries: [] as { client: 'session' | 'admin'; table: string; select?: string; eqs: unknown[][]; ilike?: unknown[] }[],
  inserts: [] as { table: string; row: Record<string, unknown> }[],
  updates: [] as { table: string; row: Record<string, unknown> }[],
}))

vi.mock('server-only', () => ({}))

function makeClient(client: 'session' | 'admin') {
  const resolveQuery = (q: { table: string; eqs: unknown[][]; ilike?: unknown[] }) => {
    if (q.table === 'registrations') {
      if (q.eqs.length >= 3) return h.collector // collector: event + runner + bib
      if (q.ilike) return h.absentFallback // case-insensitive bib fallback
      return h.absent // absent runner: event + bib
    }
    return null
  }

  const makeBuilder = (table: string) => {
    const q = { client, table, select: undefined as string | undefined, eqs: [] as unknown[][], ilike: undefined as unknown[] | undefined }
    const b: Record<string, unknown> = {
      select: (cols: string) => { q.select = cols; return b },
      eq: (col: unknown, val: unknown) => { q.eqs.push([col, val]); return b },
      ilike: (col: unknown, val: unknown) => { q.ilike = [col, val]; return b },
      maybeSingle: async () => { h.queries.push(q); return { data: resolveQuery(q), error: null } },
      insert: (row: Record<string, unknown>) => { h.inserts.push({ table, row }); return b },
      update: (row: Record<string, unknown>) => { h.updates.push({ table, row }); return b },
    }
    return b
  }

  return {
    auth: { getUser: async () => ({ data: { user: client === 'session' ? h.user : null } }) },
    rpc: async (name: string, args: Record<string, unknown>) => {
      h.rpcCalls.push({ client, name, args })
      if (name === 'repc_scanner_session') return { data: h.sessionRow ? [h.sessionRow] : [], error: null }
      return { data: h.rpcError ? null : h.rpcRows, error: h.rpcError }
    },
    from: makeBuilder,
  }
}

vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn(async () => makeClient('session')) }))
vi.mock('@/lib/supabase/service-role', () => ({ supabaseAdmin: makeClient('admin') }))

vi.mock('@/lib/django', () => ({
  fetchDjangoApi: vi.fn(async () => {
    if (h.djangoThrows) throw new Error('django down')
    return h.djangoVerify
  }),
  getDjangoConfig: () => ({ djangoUrl: 'http://django', internalApiKey: 'k' }),
}))

const { POST: CHECK_IN } = await import('@/app/api/repc/check-in/route')
const { POST: PROXY_CHECK_IN } = await import('@/app/api/repc/proxy-check-in/route')

const staffUser = {
  id: 'staff-1',
  email: 'staff@pelikat.my',
  app_metadata: { role: 'organizer' },
}

const verifiedQr = {
  valid: true,
  runner_id: 'runner-1',
  event_id: 'evt-1',
  bib_number: 'A001',
}

const TOKEN = 'a'.repeat(43)
const TOKEN_HASH = createHash('sha256').update(TOKEN).digest('hex')

const validSession = {
  status: 'valid',
  token_id: 'tok-1',
  event_id: 'evt-1',
  event_name: 'KL Night Run',
  event_date: '2026-12-31',
  label: 'Booth 2',
  expires_at: '2026-12-14T10:00:00Z',
  shirt_stock: [],
}

const rpcRow = (over: Record<string, unknown> = {}) => [
  {
    success: true,
    message: 'Check-in successful',
    registration_id: 'reg-1',
    bib_number: 'A001',
    runner_name: 'Abu Runner',
    shirt_size: 'M',
    remaining_qty: 41,
    already_checked_in: false,
    merch: null,
    ...over,
  },
]

const jsonRequest = (url: string, body: unknown, headers: Record<string, string> = {}) =>
  new Request(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  })

const collectorReg = {
  id: 'reg-collector',
  runner_id: 'runner-collector',
  bib_number: 'B002',
  runner_profiles_safe: [{ full_name: 'Abu Collector' }],
}

const absentReg = { runner_id: 'runner-absent', bib_number: 'A001' }

beforeEach(() => {
  h.user = staffUser
  h.djangoVerify = verifiedQr
  h.djangoThrows = false
  h.rpcCalls = []
  h.rpcError = null
  h.rpcRows = rpcRow()
  h.sessionRow = validSession
  h.collector = collectorReg
  h.absent = absentReg
  h.absentFallback = null
  h.queries = []
  h.inserts = []
  h.updates = []
})

describe('POST /api/repc/check-in (staff QR scan, FR-23/FR-24)', () => {
  const post = (body: Record<string, unknown>, headers?: Record<string, string>) =>
    CHECK_IN(jsonRequest('http://localhost/api/repc/check-in', body, headers))

  it('verifies the QR via Django then calls the check-in+merch RPC with exact args (FR-23)', async () => {
    const res = await post({ qr_payload: 'signed-qr', event_id: 'evt-1' })
    const body = await res.json()

    expect(h.rpcCalls).toHaveLength(1)
    expect(h.rpcCalls[0]).toEqual({
      client: 'session',
      name: 'repc_check_in_with_merch',
      args: {
        p_event_id: 'evt-1',
        p_runner_id: 'runner-1',
        p_bib_number: 'A001',
        p_is_proxy: false,
        p_consent_code: null,
        p_collected_by: 'staff@pelikat.my',
      },
    })
    expect(res.status).toBe(200)
    expect(body).toEqual({
      success: true,
      valid: true,
      message: 'Check-in successful',
      registration_id: 'reg-1',
      already_checked_in: false,
      runner: { name: 'Abu Runner', bib: 'A001', shirt_size: 'M', remaining_qty: 41 },
      merch: null,
    })
  })

  it('surfaces the duplicate check-in idempotently: already_checked_in true, RPC still called (FR-24)', async () => {
    h.rpcRows = rpcRow({ message: 'Runner is already checked in', already_checked_in: true })

    const res = await post({ qr_payload: 'signed-qr', event_id: 'evt-1' })
    const body = await res.json()

    expect(h.rpcCalls).toHaveLength(1)
    expect(body.success).toBe(true)
    expect(body.already_checked_in).toBe(true)
    expect(body.message).toBe('Runner is already checked in')
  })

  it('surfaces an RPC rejection as an unsuccessful scan (FR-24 rejection path)', async () => {
    h.rpcError = { message: 'No shirts remaining for this size' }

    const res = await post({ qr_payload: 'signed-qr', event_id: 'evt-1' })
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body).toEqual({ success: false, valid: false, message: 'No shirts remaining for this size' })
  })

  it('writes nothing itself: the audit row comes from the RPC transaction (FR-27, 099)', async () => {
    await post({ qr_payload: 'signed-qr', event_id: 'evt-1' })
    expect(h.inserts).toHaveLength(0)
    expect(h.updates).toHaveLength(0)
  })

  it('rejects unauthenticated, non-organizer and malformed requests before any RPC', async () => {
    h.user = null
    expect((await post({ qr_payload: 'x', event_id: 'evt-1' })).status).toBe(401)
    expect(h.rpcCalls).toHaveLength(0)

    h.user = { id: 'u2', email: 'r@x', app_metadata: { role: 'runner' } }
    expect((await post({ qr_payload: 'x', event_id: 'evt-1' })).status).toBe(403)

    h.user = staffUser
    const missing = await post({ qr_payload: '', event_id: '' })
    expect(missing.status).toBe(400)
    expect(((await missing.json()) as { message: string }).message).toBe('Missing QR payload or event ID')
    expect(h.rpcCalls).toHaveLength(0)
  })

  it('rejects QRs Django cannot verify, from another event, or missing runner details', async () => {
    h.djangoVerify = { valid: false, error: 'Signature expired' }
    let res = await post({ qr_payload: 'x', event_id: 'evt-1' })
    expect(((await res.json()) as { message: string }).message).toBe('Signature expired')

    h.djangoVerify = { valid: true, runner_id: 'r9', event_id: 'OTHER', bib_number: 'Z999' }
    res = await post({ qr_payload: 'x', event_id: 'evt-1' })
    expect(((await res.json()) as { message: string }).message).toBe('QR code belongs to a different event')

    h.djangoVerify = { valid: true, event_id: 'evt-1' }
    res = await post({ qr_payload: 'x', event_id: 'evt-1' })
    expect(((await res.json()) as { message: string }).message).toBe('QR code is missing runner details')

    expect(h.rpcCalls).toHaveLength(0)
  })

  it('answers 502 when the QR verification service is down', async () => {
    h.djangoThrows = true
    const res = await post({ qr_payload: 'x', event_id: 'evt-1' })
    expect(res.status).toBe(502)
    expect(h.rpcCalls).toHaveLength(0)
  })
})

describe('POST /api/repc/check-in by typed BIB (organizer session only)', () => {
  const post = (body: Record<string, unknown>, headers?: Record<string, string>) =>
    CHECK_IN(jsonRequest('http://localhost/api/repc/check-in', body, headers))

  it('finds the runner by BIB in this event, then uses the same check-in RPC', async () => {
    const body = await (await post({ bib_number: ' A001 ', event_id: 'evt-1' })).json()

    expect(h.queries[0].eqs).toEqual([['event_id', 'evt-1'], ['bib_number', 'A001']])
    expect(h.queries[0].client).toBe('session') // RLS keeps other organizers' runners out
    expect(h.rpcCalls).toEqual([
      expect.objectContaining({
        name: 'repc_check_in_with_merch',
        args: expect.objectContaining({ p_runner_id: 'runner-absent', p_bib_number: 'A001', p_is_proxy: false }),
      }),
    ])
    expect(body.success).toBe(true)
  })

  it('matches lower case, but never treats what was typed as a wildcard', async () => {
    h.absent = null
    h.absentFallback = absentReg
    await post({ bib_number: 'a001', event_id: 'evt-1' })
    expect(h.queries.at(-1)?.ilike).toEqual(['bib_number', 'a001'])

    await post({ bib_number: 'A%_1', event_id: 'evt-1' })
    expect(h.queries.at(-1)?.ilike).toEqual(['bib_number', 'A\\%\\_1'])

    h.queries = []
    h.rpcCalls = []
    const body = await (await post({ bib_number: '*', event_id: 'evt-1' })).json()
    expect(h.queries).toHaveLength(1) // exact match only
    expect(body).toMatchObject({ success: false, message: 'No runner with BIB * in this event' })
    expect(h.rpcCalls).toHaveLength(0)
  })

  it('checks in an invited guest who has no account: no runner id, matched by BIB (105)', async () => {
    h.absent = { runner_id: null, bib_number: 'PHV-02' }
    h.rpcRows = rpcRow({ runner_name: 'Datin Vip', bib_number: 'PHV-02', shirt_size: null, remaining_qty: null })
    const body = await (await post({ bib_number: 'PHV-02', event_id: 'evt-1' })).json()

    expect(h.rpcCalls[0].args).toMatchObject({ p_runner_id: null, p_bib_number: 'PHV-02' })
    expect(body).toMatchObject({ success: true, runner: { name: 'Datin Vip', bib: 'PHV-02' } })
  })

  it('a part-timer link cannot check in by BIB: it must scan the QR', async () => {
    const res = await post({ bib_number: 'A001' }, { 'x-scanner-token': TOKEN })
    expect(res.status).toBe(403)
    expect(await res.json()).toMatchObject({ success: false, message: "Scan the runner's QR code to check them in" })
    expect(h.queries).toHaveLength(0)
    expect(h.rpcCalls.map((c) => c.name)).toEqual(['repc_scanner_session'])
  })
})

describe('POST /api/repc/check-in with a scanner link (Track 4)', () => {
  const post = (body: Record<string, unknown>, token = TOKEN) =>
    CHECK_IN(jsonRequest('http://localhost/api/repc/check-in', body, { 'x-scanner-token': token }))

  it('checks the link, then checks in through the service-role scanner RPC with the token hash', async () => {
    h.user = null // no session needed
    const res = await post({ qr_payload: 'signed-qr', staff_name: '  Siti  ' })
    const body = await res.json()

    expect(h.rpcCalls.map((c) => [c.client, c.name])).toEqual([
      ['admin', 'repc_scanner_session'],
      ['admin', 'repc_scanner_check_in'],
    ])
    expect(h.rpcCalls[0].args).toEqual({ p_token_hash: TOKEN_HASH })
    expect(h.rpcCalls[1].args).toEqual({
      p_token_hash: TOKEN_HASH,
      p_runner_id: 'runner-1',
      p_bib_number: 'A001',
      p_method: 'self',
      p_consent_code: null,
      p_collector_registration_id: null,
      p_representative: null,
      p_staff_name: 'Siti',
    })
    expect(body.success).toBe(true)
    expect(JSON.stringify(h.rpcCalls)).not.toContain(TOKEN) // only the hash leaves the route
  })

  it("uses the token's event, never one from the body", async () => {
    h.djangoVerify = { ...verifiedQr, event_id: 'evt-other' }
    const res = await post({ qr_payload: 'signed-qr', event_id: 'evt-other' })
    expect(((await res.json()) as { message: string }).message).toBe('QR code belongs to a different event')
    expect(h.rpcCalls.map((c) => c.name)).toEqual(['repc_scanner_session'])
  })

  it('a malformed token is refused before any database call', async () => {
    const res = await post({ qr_payload: 'signed-qr' }, 'short')
    expect(res.status).toBe(401)
    expect(await res.json()).toMatchObject({ link_status: 'invalid' })
    expect(h.rpcCalls).toHaveLength(0)
  })

  it('a revoked link answers 401 with link_status, even with an organizer session cookie', async () => {
    h.sessionRow = { status: 'revoked' }
    const res = await post({ qr_payload: 'signed-qr' })
    expect(res.status).toBe(401)
    expect(await res.json()).toMatchObject({ link_status: 'revoked', success: false })
    expect(h.rpcCalls.map((c) => c.name)).toEqual(['repc_scanner_session'])
  })

  it('maps a link that expires mid-request (SQLSTATE RS401) to 401 expired', async () => {
    h.rpcError = { message: 'This scanner link has expired', code: 'RS401' }
    const res = await post({ qr_payload: 'signed-qr' })
    expect(res.status).toBe(401)
    expect(await res.json()).toMatchObject({ link_status: 'expired' })
  })
})

describe('POST /api/repc/proxy-check-in (consent + collector QR, FR-26/FR-27)', () => {
  const post = (body: Record<string, unknown>, headers?: Record<string, string>) =>
    PROXY_CHECK_IN(jsonRequest('http://localhost/api/repc/proxy-check-in', body, headers))

  const validBody = {
    event_id: 'evt-1',
    absent_bib_number: 'A001',
    consent_code: 'abc123',
    collector_qr_payload: 'collector-qr',
  }

  it("validates the collector and passes their registration to the RPC with the uppercased code (FR-26)", async () => {
    const res = await post(validBody)
    const body = await res.json()

    expect(h.rpcCalls).toHaveLength(1)
    expect(h.rpcCalls[0].args).toEqual({
      p_event_id: 'evt-1',
      p_runner_id: 'runner-absent',
      p_bib_number: 'A001',
      p_is_proxy: true,
      p_consent_code: 'ABC123',
      p_collected_by: 'staff@pelikat.my',
      p_method: 'proxy_consent',
      p_collector_registration_id: 'reg-collector',
      p_representative: null,
    })
    expect(body.success).toBe(true)
    expect(body.collector).toEqual({
      runner_id: 'runner-collector',
      bib: 'B002',
      name: 'Abu Collector',
    })
  })

  it('leaves collector fields, consent-code use and the audit row to the RPC (FR-27, 099)', async () => {
    await post(validBody)
    // The old route-side update of repc_collections matched 0 rows (RLS, no
    // policies); 099 records everything inside the check-in transaction.
    expect(h.updates).toHaveLength(0)
    expect(h.inserts).toHaveLength(0)
  })

  it('rejects missing fields, unverified collector QR and cross-event collectors (FR-26)', async () => {
    expect((await post({ ...validBody, consent_code: '' })).status).toBe(400)

    h.djangoVerify = { valid: false, error: 'Bad collector QR' }
    let res = await post(validBody)
    expect(((await res.json()) as { message: string }).message).toBe('Bad collector QR')

    h.djangoVerify = { valid: true, event_id: 'other-event', runner_id: 'rc', bib_number: 'B002' }
    res = await post(validBody)
    expect(((await res.json()) as { message: string }).message).toBe(
      'Collector must be registered in the same event'
    )
    expect(h.rpcCalls).toHaveLength(0)
  })

  it('requires the collector to be a registered participant of the event', async () => {
    h.collector = null
    const res = await post(validBody)
    expect(((await res.json()) as { message: string }).message).toBe(
      'Collector must be a registered participant in the same event'
    )
    expect(h.rpcCalls).toHaveLength(0)
  })

  it('falls back to a case-insensitive BIB lookup for the absent runner', async () => {
    h.absent = null
    h.absentFallback = absentReg

    const res = await post({ ...validBody, absent_bib_number: 'a001' })
    const body = await res.json()

    expect(h.rpcCalls[0].args).toEqual(
      expect.objectContaining({ p_runner_id: 'runner-absent', p_bib_number: 'A001' })
    )
    expect(body.success).toBe(true)
  })

  it('rejects self-collection and unknown absent runners (FR-26)', async () => {
    h.absent = { runner_id: 'runner-collector', bib_number: 'B002' }
    let res = await post({ ...validBody, absent_bib_number: 'B002' })
    expect(((await res.json()) as { message: string }).message).toBe(
      'Use normal QR check-in when the runner is collecting their own race pack'
    )

    h.absent = null
    res = await post(validBody)
    expect(((await res.json()) as { message: string }).message).toBe('Absent runner registration not found')
    expect(h.rpcCalls).toHaveLength(0)
  })

  it('requires an active consent code at the SQL layer — expired/used codes fail the RPC', async () => {
    h.rpcError = { message: 'Invalid or expired consent code' }

    const res = await post(validBody)
    const body = await res.json()
    expect(body).toEqual({ success: false, valid: false, message: 'Invalid or expired consent code' })
  })

  it("scanner links look registrations up with the service role, filtered by the token's event", async () => {
    h.user = null
    const res = await post({ ...validBody, event_id: 'evt-ignored' }, { 'x-scanner-token': TOKEN })
    const body = await res.json()

    expect(body.success).toBe(true)
    expect(h.queries.every((q) => q.client === 'admin')).toBe(true)
    expect(h.queries.every((q) => q.eqs.some(([col, val]) => col === 'event_id' && val === 'evt-1'))).toBe(true)
    const scannerCall = h.rpcCalls.find((c) => c.name === 'repc_scanner_check_in')
    expect(scannerCall?.args).toMatchObject({
      p_token_hash: TOKEN_HASH,
      p_method: 'proxy_consent',
      p_consent_code: 'ABC123',
      p_collector_registration_id: 'reg-collector',
    })
  })
})

describe('FR-25: shirt inventory decrement (migration 028 SQL pins)', () => {
  const migration = readFileSync(
    path.join(process.cwd(), 'supabase', 'migrations', '028_setup_repc_shirt_inventory_checkin.sql'),
    'utf-8'
  )

  it('decrements claimed_qty atomically inside repc_check_in_registration', () => {
    const fn = migration.slice(
      migration.indexOf('create or replace function public.repc_check_in_registration'),
      migration.indexOf('grant execute on function public.repc_check_in_registration')
    )
    expect(fn).toContain('update public.event_shirt_inventory')
    expect(fn).toContain('set claimed_qty = claimed_qty + 1')
    expect(fn).toContain('returning initial_qty - claimed_qty into v_remaining')
  })

  it('refuses collection when no shirts remain for the size', () => {
    expect(migration).toContain("return query select false, 'No shirts remaining for this size'")
    expect(migration).toContain('if v_remaining <= 0 then')
  })

  it('lock-free idempotent duplicate: re-computes remaining qty without decrementing', () => {
    const dupIdx = migration.indexOf('if v_reg.checked_in then')
    const dupBlock = migration.slice(dupIdx, migration.indexOf('end if;', dupIdx))
    expect(dupBlock).toContain('select initial_qty - claimed_qty')
    expect(dupBlock).not.toContain('claimed_qty + 1')
  })

  it('accepts only unused, unexpired consent codes for proxy collection', () => {
    expect(migration).toContain('is_used = false')
    expect(migration).toContain('expires_at > now()')
  })
})
