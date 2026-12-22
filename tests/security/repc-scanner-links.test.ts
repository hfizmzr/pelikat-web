// @vitest-environment node
// Covers: Track 4 (migration 099) — part-timer scanner links, representative
// proof upload + rollback, proof viewer access; NFR05/NFR06/NFR10.

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createHash } from 'node:crypto'
import {
  REPC_CHECK_IN_RPC,
  REPC_METHOD_LABEL,
  normalizeRepcCheckInResult,
  normalizeRepresentativePhone,
  scannerLinkState,
  validateRepresentative,
} from '@/lib/repc'

const h = vi.hoisted(() => ({
  user: null as Record<string, unknown> | null,
  djangoVerify: null as Record<string, unknown> | null,
  rpc: {} as Record<string, { data: unknown; error: { message: string; code?: string } | null }>,
  rpcCalls: [] as { client: 'session' | 'admin'; name: string; args: Record<string, unknown> }[],
  tableRows: [] as unknown[],
  tableError: null as { message: string } | null,
  queries: [] as { table: string; select?: string; eqs: unknown[][] }[],
  single: null as unknown,
  fetchCalls: [] as { url: string; init: RequestInit }[],
  fetchImpl: null as null | ((url: string, init: RequestInit) => Promise<Response>),
}))

vi.mock('server-only', () => ({}))

function makeClient(client: 'session' | 'admin') {
  return {
    auth: { getUser: async () => ({ data: { user: client === 'session' ? h.user : null } }) },
    rpc: async (name: string, args: Record<string, unknown>) => {
      h.rpcCalls.push({ client, name, args })
      return h.rpc[name] ?? { data: null, error: { message: `unexpected rpc ${name}` } }
    },
    from: (table: string) => {
      const q = { table, select: undefined as string | undefined, eqs: [] as unknown[][] }
      const b: Record<string, unknown> = {
        select: (cols: string) => { q.select = cols; return b },
        eq: (col: unknown, val: unknown) => { q.eqs.push([col, val]); return b },
        order: () => b,
        ilike: () => b,
        maybeSingle: async () => { h.queries.push(q); return { data: h.single, error: null } },
        limit: async () => { h.queries.push(q); return { data: h.tableRows, error: h.tableError } },
      }
      return b
    },
  }
}

vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn(async () => makeClient('session')) }))
vi.mock('@/lib/supabase/service-role', () => ({ supabaseAdmin: makeClient('admin') }))
vi.mock('@/lib/django', () => ({
  fetchDjangoApi: vi.fn(async () => h.djangoVerify),
  getDjangoConfig: () => ({ djangoUrl: 'http://django', internalApiKey: 'internal-key' }),
}))

vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
  h.fetchCalls.push({ url, init })
  if (!h.fetchImpl) throw new Error('no fetch stub')
  return h.fetchImpl(url, init)
})

const tokens = await import('@/app/api/repc/scanner-tokens/route')
const revoke = await import('@/app/api/repc/scanner-tokens/[id]/revoke/route')
const session = await import('@/app/api/repc/scanner-session/route')
const preview = await import('@/app/api/repc/preview/route')
const representative = await import('@/app/api/repc/representative-check-in/route')
const proofs = await import('@/app/api/repc/proofs/[collectionId]/[kind]/route')
const server = await import('@/lib/repc-server')

const EVENT = '11111111-1111-4111-8111-111111111111'
const organizer = { id: 'org-user', email: 'org@pelikat.my', app_metadata: { role: 'organizer', organizer_id: 'org-1' } }
const TOKEN = 'b'.repeat(43)
const TOKEN_HASH = createHash('sha256').update(TOKEN).digest('hex')
const validSession = {
  status: 'valid', token_id: 'tok-1', event_id: EVENT, event_name: 'KL Night Run', event_date: '2026-12-31',
  label: 'Booth 2', expires_at: '2026-12-14T10:00:00Z', shirt_stock: [{ size: 'M', remaining: 9 }],
}

const json = (url: string, body: unknown, headers: Record<string, string> = {}) =>
  new Request(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) })

beforeEach(() => {
  h.user = organizer
  h.djangoVerify = { valid: true, runner_id: 'runner-1', event_id: EVENT, bib_number: 'A001' }
  h.rpc = {}
  h.rpcCalls = []
  h.tableRows = []
  h.tableError = null
  h.queries = []
  h.single = null
  h.fetchCalls = []
  h.fetchImpl = null
})

describe('scanner token helpers', () => {
  it('generates 43-char base64url tokens and hashes only well-formed ones', () => {
    const token = server.generateScannerToken()
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(server.hashScannerToken(token)).toBe(createHash('sha256').update(token).digest('hex'))
    expect(server.hashScannerToken('nope')).toBeNull()
    expect(server.hashScannerToken(`${'a'.repeat(42)}/`)).toBeNull()
  })

  it('maps RS401 errors to link statuses and ignores everything else', () => {
    expect(server.linkStatusFromRpcError({ message: 'This scanner link was revoked', code: 'RS401' })).toBe('revoked')
    expect(server.linkStatusFromRpcError({ message: 'This scanner link has expired', code: 'RS401' })).toBe('expired')
    expect(server.linkStatusFromRpcError({ message: 'This scanner link is not valid', code: 'RS401' })).toBe('invalid')
    expect(server.linkStatusFromRpcError({ message: 'no longer available', code: 'RS401' })).toBe('unavailable')
    expect(server.linkStatusFromRpcError({ message: 'revoked', code: 'P0001' })).toBeNull()
    expect(server.linkStatusFromRpcError(null)).toBeNull()
  })
})

describe('POST/GET /api/repc/scanner-tokens', () => {
  it('creates a link: only the hash goes to the RPC, the URL with the token comes back once', async () => {
    h.rpc.repc_create_scanner_token = {
      data: [{ id: 'tok-1', label: 'Booth 2', expires_at: '2026-12-14T01:00:00Z', created_at: '2026-12-13T13:00:00Z' }],
      error: null,
    }
    const res = await tokens.POST(json('http://app.test/api/repc/scanner-tokens', { event_id: EVENT, label: ' Booth 2 ', hours: 12 }))
    const body = await res.json()

    expect(res.status).toBe(201)
    expect(res.headers.get('cache-control')).toBe('no-store')
    const token = (body.url as string).split('/repc/scan/')[1]
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/)
    const args = h.rpcCalls[0].args
    expect(args.p_token_hash).toBe(createHash('sha256').update(token).digest('hex'))
    expect(args).toMatchObject({ p_event_id: EVENT, p_label: 'Booth 2' })
    expect(JSON.stringify(args)).not.toContain(token)
    const hours = (new Date(args.p_expires_at as string).getTime() - Date.now()) / 3_600_000
    expect(hours).toBeGreaterThan(11.9)
    expect(hours).toBeLessThan(12.1)
    expect(body.link).toMatchObject({ id: 'tok-1', scan_count: 0, revoked_at: null })
  })

  it('caps a 7-day link just inside the database limit', async () => {
    h.rpc.repc_create_scanner_token = { data: [{ id: 't', label: 'x', expires_at: 'x', created_at: 'x' }], error: null }
    await tokens.POST(json('http://app.test/api/repc/scanner-tokens', { event_id: EVENT, label: 'Week', hours: 168 }))
    const ms = new Date(h.rpcCalls[0].args.p_expires_at as string).getTime() - Date.now()
    expect(ms).toBeLessThan(168 * 3_600_000)
  })

  it.each([
    [{ event_id: 'nope', label: 'x', hours: 4 }, 'Missing event'],
    [{ event_id: EVENT, label: '', hours: 4 }, 'Give the link a name (up to 60 characters).'],
    [{ event_id: EVENT, label: 'x'.repeat(61), hours: 4 }, 'Give the link a name (up to 60 characters).'],
    [{ event_id: EVENT, label: 'x', hours: 169 }, 'A scanner link can last from 15 minutes to 7 days.'],
    [{ event_id: EVENT, label: 'x', hours: '4' }, 'A scanner link can last from 15 minutes to 7 days.'],
  ])('rejects bad input %j', async (body, error) => {
    const res = await tokens.POST(json('http://app.test/api/repc/scanner-tokens', body))
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe(error)
    expect(h.rpcCalls).toHaveLength(0)
  })

  it('surfaces database refusals (20-link cap, draft event) as 400', async () => {
    h.rpc.repc_create_scanner_token = { data: null, error: { message: 'This event already has 20 active scanner links. Revoke one first.' } }
    const res = await tokens.POST(json('http://app.test/api/repc/scanner-tokens', { event_id: EVENT, label: 'x', hours: 4 }))
    expect(res.status).toBe(400)
    expect((await res.json()).error).toContain('20 active')
  })

  it('only organizers and admins can create or list links', async () => {
    h.user = null
    expect((await tokens.POST(json('http://app.test/x', { event_id: EVENT, label: 'x', hours: 4 }))).status).toBe(401)
    h.user = { id: 'r', app_metadata: { role: 'runner' } }
    expect((await tokens.GET(new Request(`http://app.test/x?event_id=${EVENT}`))).status).toBe(403)
    expect(h.rpcCalls).toHaveLength(0)
  })

  it('lists the event links with explicit columns (never the hash)', async () => {
    h.tableRows = [{ id: 'tok-1', label: 'Booth 2' }]
    const res = await tokens.GET(new Request(`http://app.test/api/repc/scanner-tokens?event_id=${EVENT}`))
    expect((await res.json()).links).toEqual([{ id: 'tok-1', label: 'Booth 2' }])
    expect(h.queries[0].table).toBe('repc_scanner_tokens')
    expect(h.queries[0].select).not.toContain('token_hash')
    expect(h.queries[0].eqs).toEqual([['event_id', EVENT]])
  })
})

describe('POST /api/repc/scanner-tokens/:id/revoke', () => {
  const call = (id = 'tok-1') => revoke.POST(new Request('http://app.test/x', { method: 'POST' }), { params: Promise.resolve({ id }) })

  it('revokes through the RPC', async () => {
    h.rpc.repc_revoke_scanner_token = { data: true, error: null }
    const res = await call()
    expect(res.status).toBe(200)
    expect(h.rpcCalls[0]).toMatchObject({ client: 'session', args: { p_token_id: 'tok-1' } })
  })

  it("404s when the link isn't the caller's", async () => {
    h.rpc.repc_revoke_scanner_token = { data: false, error: null }
    expect((await call()).status).toBe(404)
  })

  it('requires an organizer session', async () => {
    h.user = null
    expect((await call()).status).toBe(401)
  })
})

describe('GET /api/repc/scanner-session', () => {
  const get = (token?: string) =>
    session.GET(new Request('http://app.test/api/repc/scanner-session', { headers: token ? { 'x-scanner-token': token } : {} }))

  it('returns event, label, expiry and stock for a valid link', async () => {
    h.rpc.repc_scanner_session = { data: [validSession], error: null }
    const res = await get(TOKEN)
    expect(await res.json()).toEqual({
      link_status: 'valid',
      event: { id: EVENT, name: 'KL Night Run', date: '2026-12-31' },
      label: 'Booth 2',
      expires_at: '2026-12-14T10:00:00Z',
      shirt_stock: [{ size: 'M', remaining: 9 }],
    })
    expect(h.rpcCalls[0]).toEqual({ client: 'admin', name: 'repc_scanner_session', args: { p_token_hash: TOKEN_HASH } })
  })

  it.each(['expired', 'revoked', 'unavailable', 'invalid'])('answers 401 %s', async (status) => {
    h.rpc.repc_scanner_session = { data: [{ status }], error: null }
    const res = await get(TOKEN)
    expect(res.status).toBe(401)
    expect((await res.json()).link_status).toBe(status)
  })

  it('answers 401 invalid with no token and 502 on a database error', async () => {
    expect((await get()).status).toBe(401)
    h.rpc.repc_scanner_session = { data: null, error: { message: 'boom' } }
    expect((await get(TOKEN)).status).toBe(502)
  })
})

describe('POST /api/repc/preview', () => {
  const previewRow = {
    success: true, message: 'Ready to check in', registration_id: 'reg-1', runner_name: 'Abu Runner', bib_number: 'A001',
    shirt_size: 'M', already_checked_in: false, collection_method: null, collected_at: null, pending_merch: 2,
  }

  it('verifies the QR and returns the runner without checking in (session)', async () => {
    h.rpc.repc_preview_check_in = { data: [previewRow], error: null }
    const res = await preview.POST(json('http://app.test/x', { qr_payload: 'qr', event_id: EVENT }))
    expect((await res.json()).preview).toEqual({
      qrPayload: 'qr', runnerName: 'Abu Runner', bibNumber: 'A001', shirtSize: 'M',
      alreadyCheckedIn: false, collectionMethod: null, collectedAt: null, pendingMerch: 2,
    })
    expect(h.rpcCalls).toEqual([
      { client: 'session', name: 'repc_preview_check_in', args: { p_event_id: EVENT, p_runner_id: 'runner-1', p_bib_number: 'A001' } },
    ])
  })

  it('looks a typed BIB up for an organizer, without checking in', async () => {
    h.single = { runner_id: 'runner-1', bib_number: 'A001' }
    h.rpc.repc_preview_check_in = { data: [previewRow], error: null }
    const body = await (await preview.POST(json('http://app.test/x', { bib_number: 'a001', event_id: EVENT }))).json()

    expect(body.preview).toMatchObject({ qrPayload: null, runnerName: 'Abu Runner', bibNumber: 'A001' })
    expect(h.rpcCalls.map((c) => c.name)).toEqual(['repc_preview_check_in'])
  })

  it('previews an invited guest who has no account (105)', async () => {
    h.single = { runner_id: null, bib_number: 'PHV-02' }
    h.rpc.repc_preview_check_in = {
      data: [{ ...previewRow, runner_name: 'Datin Vip', bib_number: 'PHV-02', shirt_size: null, pending_merch: 0 }],
      error: null,
    }
    const body = await (await preview.POST(json('http://app.test/x', { bib_number: 'PHV-02', event_id: EVENT }))).json()
    expect(body.preview).toMatchObject({ runnerName: 'Datin Vip', bibNumber: 'PHV-02', shirtSize: null })
    expect(h.rpcCalls[0].args).toEqual({ p_event_id: EVENT, p_runner_id: null, p_bib_number: 'PHV-02' })
  })

  it('says which BIB was not found', async () => {
    const body = await (await preview.POST(json('http://app.test/x', { bib_number: 'Z999', event_id: EVENT }))).json()
    expect(body).toEqual({ success: false, message: 'No runner with BIB Z999 in this event' })
    expect(h.rpcCalls).toHaveLength(0)
  })

  it('refuses a typed BIB from a scanner link before any lookup', async () => {
    h.user = null
    h.rpc.repc_scanner_session = { data: [validSession], error: null }
    const res = await preview.POST(json('http://app.test/x', { bib_number: 'A001' }, { 'x-scanner-token': TOKEN }))
    expect(res.status).toBe(403)
    expect(h.queries).toHaveLength(0)
    expect(h.rpcCalls.map((c) => c.name)).toEqual(['repc_scanner_session'])
  })

  it('passes the token hash for scanner links', async () => {
    h.user = null
    h.rpc.repc_scanner_session = { data: [validSession], error: null }
    h.rpc.repc_preview_check_in = { data: [previewRow], error: null }
    await preview.POST(json('http://app.test/x', { qr_payload: 'qr' }, { 'x-scanner-token': TOKEN }))
    expect(h.rpcCalls[1]).toMatchObject({ client: 'admin', args: { p_token_hash: TOKEN_HASH, p_event_id: EVENT } })
  })

  it('reports registration problems as unsuccessful', async () => {
    h.rpc.repc_preview_check_in = { data: [{ success: false, message: 'Registration not found' }], error: null }
    const body = await (await preview.POST(json('http://app.test/x', { qr_payload: 'qr', event_id: EVENT }))).json()
    expect(body).toEqual({ success: false, message: 'Registration not found' })
  })
})

describe('POST /api/repc/representative-check-in', () => {
  const jpeg = () => new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])], { type: 'image/jpeg' })
  const form = (over: Record<string, string | Blob | null> = {}) => {
    const f = new FormData()
    const fields: Record<string, string | Blob | null> = {
      qr_payload: 'qr', event_id: EVENT, name: 'Ahmad Rep', phone: '013-777 8888', ic_number: '',
      face: jpeg(), ic: jpeg(), ...over,
    }
    for (const [k, v] of Object.entries(fields)) {
      if (v === null) continue
      if (typeof v === 'string') f.set(k, v)
      else f.set(k, v, `${k}.jpg`)
    }
    return f
  }
  const post = (f: FormData, headers: Record<string, string> = {}) =>
    representative.POST(new Request('http://app.test/x', { method: 'POST', body: f, headers }))

  const okPreview = { data: [{ success: true, message: 'Ready', registration_id: 'reg-1', already_checked_in: false }], error: null }
  const upload = { face_path: `${EVENT}/reg-1/1765612345678-face.enc`, ic_path: `${EVENT}/reg-1/1765612345678-ic.enc`, ic_number_encrypted: null }

  beforeEach(() => {
    h.rpc.repc_preview_check_in = okPreview
    h.rpc.repc_check_in_with_merch = {
      data: [{ success: true, message: 'Check-in successful', registration_id: 'reg-1', bib_number: 'A001', runner_name: 'Abu Runner', shirt_size: 'M', remaining_qty: 8, already_checked_in: false, merch: null }],
      error: null,
    }
    h.fetchImpl = async (url) =>
      url.endsWith('/encrypt')
        ? new Response(JSON.stringify({ status: 'ok', ...upload }), { status: 201 })
        : new Response(JSON.stringify({ status: 'ok' }), { status: 200 })
  })

  it('uploads both photos, then checks in with the stored paths and normalised phone', async () => {
    const res = await post(form({ ic_number: '010101-14-5123' }))
    const body = await res.json()

    expect(body).toMatchObject({ success: true, representative: { name: 'Ahmad Rep' } })
    const encrypt = h.fetchCalls.find((c) => c.url === 'http://django/ai/documents/repc-proof/encrypt')
    expect(encrypt).toBeDefined()
    expect((encrypt!.init.headers as Record<string, string>)['X-Internal-Key']).toBe('internal-key')
    const sent = encrypt!.init.body as FormData
    expect(sent.get('event_id')).toBe(EVENT)
    expect(sent.get('registration_id')).toBe('reg-1')
    expect(sent.get('ic_number')).toBe('010101-14-5123')
    expect(sent.get('face')).toBeInstanceOf(Blob)

    const checkIn = h.rpcCalls.find((c) => c.name === 'repc_check_in_with_merch')
    expect(checkIn?.args).toMatchObject({
      p_method: 'proxy_qr_proof',
      p_is_proxy: true,
      p_representative: {
        name: 'Ahmad Rep', phone: '0137778888', photo_path: upload.face_path, ic_photo_path: upload.ic_path, ic_encrypted: null,
      },
    })
    expect(h.fetchCalls.some((c) => c.url.endsWith('/delete'))).toBe(false)
  })

  it.each([
    [{ name: 'A' }, "Enter the representative's full name."],
    [{ phone: '12ab' }, 'Enter a valid phone number for the representative.'],
    [{ face: null }, "Take a photo of the representative's face."],
    [{ ic: null }, "Take a photo of the representative's IC."],
    [{ ic_number: '!!' }, 'Enter a valid IC or passport number, or leave it empty.'],
  ])('rejects %j before verifying or uploading', async (over, message) => {
    const res = await post(form(over))
    expect(res.status).toBe(400)
    expect((await res.json()).message).toBe(message)
    expect(h.fetchCalls).toHaveLength(0)
    expect(h.rpcCalls).toHaveLength(0)
  })

  it('works for a runner an organizer found by BIB', async () => {
    h.single = { runner_id: 'runner-1', bib_number: 'A001' }
    const res = await post(form({ qr_payload: null, bib_number: 'A001' }))
    expect((await res.json()).success).toBe(true)
    expect(h.rpcCalls.at(-1)).toMatchObject({
      name: 'repc_check_in_with_merch',
      args: { p_runner_id: 'runner-1', p_bib_number: 'A001', p_method: 'proxy_qr_proof' },
    })
  })

  it('never uploads photos for a kit that is already collected', async () => {
    h.rpc.repc_preview_check_in = { data: [{ ...okPreview.data[0], already_checked_in: true }], error: null }
    const body = await (await post(form())).json()
    expect(body).toMatchObject({ success: false, message: 'This race kit has already been collected' })
    expect(h.fetchCalls).toHaveLength(0)
  })

  it('deletes the uploaded photos when the check-in fails', async () => {
    h.rpc.repc_check_in_with_merch = { data: [{ success: false, message: 'No shirts remaining for this size' }], error: null }
    const body = await (await post(form())).json()
    expect(body).toMatchObject({ success: false, message: 'No shirts remaining for this size' })
    const del = h.fetchCalls.find((c) => c.url === 'http://django/ai/documents/repc-proof/delete')
    expect(JSON.parse(del!.init.body as string)).toEqual({ registration_id: 'reg-1', paths: [upload.face_path, upload.ic_path] })
  })

  it('deletes the photos when another booth collected the kit first', async () => {
    h.rpc.repc_check_in_with_merch = { data: [{ success: true, already_checked_in: true, message: 'Runner is already checked in' }], error: null }
    const body = await (await post(form())).json()
    expect(body).toMatchObject({ success: false, message: 'This race kit has already been collected' })
    expect(h.fetchCalls.some((c) => c.url.endsWith('/delete'))).toBe(true)
  })

  it('deletes the photos and locks the page when the link dies mid-request', async () => {
    h.user = null
    h.rpc.repc_scanner_session = { data: [validSession], error: null }
    h.rpc.repc_scanner_check_in = { data: null, error: { message: 'This scanner link was revoked', code: 'RS401' } }
    const res = await post(form({ event_id: null, staff_name: 'Siti' }), { 'x-scanner-token': TOKEN })
    expect(res.status).toBe(401)
    expect((await res.json()).link_status).toBe('revoked')
    expect(h.fetchCalls.some((c) => c.url.endsWith('/delete'))).toBe(true)
    const scannerCall = h.rpcCalls.find((c) => c.name === 'repc_scanner_check_in')
    expect(scannerCall?.args).toMatchObject({ p_token_hash: TOKEN_HASH, p_method: 'proxy_qr_proof', p_staff_name: 'Siti' })
  })

  it.each([
    [413, 'A photo is too large. Retake it and try again.'],
    [422, 'Enter a valid IC or passport number, or leave it empty.'],
    [429, 'Too many uploads for this event right now. Wait a minute and try again.'],
    [500, 'Could not store the photos. Try again.'],
  ])('maps a Django %i to a readable message and does not check in', async (status, message) => {
    h.fetchImpl = async () => new Response('{}', { status })
    const body = await (await post(form())).json()
    expect(body).toEqual({ success: false, valid: false, message })
    expect(h.rpcCalls.some((c) => c.name === 'repc_check_in_with_merch')).toBe(false)
  })

  it('answers 502 when photo storage is unreachable', async () => {
    h.fetchImpl = async () => { throw new Error('down') }
    expect((await post(form())).status).toBe(502)
  })
})

describe('GET /api/repc/proofs/:collectionId/:kind', () => {
  const get = (kind = 'face') =>
    proofs.GET(new Request('http://app.test/x'), { params: Promise.resolve({ collectionId: 'col-1', kind }) })

  it('streams the decrypted photo with no-store after the owner check', async () => {
    h.rpc.repc_proof_path = { data: [{ registration_id: 'reg-1', path: `${EVENT}/reg-1/1-face.enc`, purged: false }], error: null }
    h.fetchImpl = async () => new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { 'content-type': 'image/jpeg' } })
    const res = await get()
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('image/jpeg')
    expect(res.headers.get('cache-control')).toContain('no-store')
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]))
    expect(h.rpcCalls[0]).toMatchObject({ client: 'session', args: { p_collection_id: 'col-1', p_kind: 'face' } })
    expect(JSON.parse(h.fetchCalls[0].init.body as string)).toEqual({ registration_id: 'reg-1', path: `${EVENT}/reg-1/1-face.enc` })
  })

  it("404s for another organizer's collection and unknown kinds", async () => {
    h.rpc.repc_proof_path = { data: [], error: null }
    expect((await get()).status).toBe(404)
    expect((await get('selfie')).status).toBe(404)
  })

  it('410s once the 30-day purge has run', async () => {
    h.rpc.repc_proof_path = { data: [{ registration_id: 'reg-1', path: null, purged: true }], error: null }
    expect((await get('ic')).status).toBe(410)
    expect(h.fetchCalls).toHaveLength(0)
  })

  it('refuses anything that is not an image from the decrypt service', async () => {
    h.rpc.repc_proof_path = { data: [{ registration_id: 'reg-1', path: 'p', purged: false }], error: null }
    h.fetchImpl = async () => new Response('<html>', { status: 200, headers: { 'content-type': 'text/html' } })
    expect((await get()).status).toBe(502)
  })

  it('is never available to scanner links or runners', async () => {
    h.user = null
    expect((await get()).status).toBe(401)
    h.user = { id: 'r', app_metadata: { role: 'runner' } }
    expect((await get()).status).toBe(403)
    expect(h.rpcCalls).toHaveLength(0)
  })
})

describe('REPC check-in & representative helpers', () => {
  it('normalizes REPC check-in RPC results safely and partitions merch handover', () => {
    expect(REPC_CHECK_IN_RPC).toBe('repc_check_in_with_merch')
    expect(REPC_METHOD_LABEL.proxy_qr_proof).toBe('Representative')

    expect(normalizeRepcCheckInResult(null)).toEqual({
      success: false,
      message: 'Could not complete check-in.',
      registrationId: null,
      bibNumber: null,
      runnerName: null,
      shirtSize: null,
      remainingQty: null,
      alreadyCheckedIn: false,
      merch: null,
    })

    const res = normalizeRepcCheckInResult({
      success: true,
      message: 'Checked in',
      registration_id: 'reg-1',
      bib_number: 'A101',
      runner_name: 'Aina',
      shirt_size: 'M',
      remaining_qty: 9,
      already_checked_in: false,
      merch: [
        { order_number: 'ORD-1', item_count: 2, collected: true },
        { order_number: 'ORD-2', item_count: 1, collected: false },
      ],
    })
    expect(res.merch).toEqual({
      collected: [{ orderNumber: 'ORD-1', itemCount: 2 }],
      notPacked: [{ orderNumber: 'ORD-2', itemCount: 1 }],
    })
  })

  it('evaluates scanner link lifecycle with revocation taking precedence over expiry', () => {
    const now = Date.parse('2026-12-19T12:00:00Z')
    expect(scannerLinkState({ expires_at: '2026-12-19T11:00:00Z', revoked_at: '2026-12-19T10:00:00Z' }, now)).toBe('revoked')
    expect(scannerLinkState({ expires_at: '2026-12-19T12:00:00Z', revoked_at: null }, now)).toBe('expired')
    expect(scannerLinkState({ expires_at: '2026-12-19T13:00:00Z', revoked_at: null }, now)).toBe('active')
  })

  it('normalizes representative phones and validates required proof fields', () => {
    expect(normalizeRepresentativePhone('+60 12-345 6789')).toBe('+60123456789')
    const blob = new Blob(['x'], { type: 'image/jpeg' })

    expect(
      validateRepresentative({ name: 'A', phone: '+60123456789', icNumber: '' }, { face: blob, ic: blob }),
    ).toMatch(/full name/i)
    expect(
      validateRepresentative({ name: 'Ali Bin Abu', phone: '123', icNumber: '' }, { face: blob, ic: blob }),
    ).toMatch(/phone number/i)
    expect(
      validateRepresentative({ name: 'Ali Bin Abu', phone: '+60123456789', icNumber: '!' }, { face: blob, ic: blob }),
    ).toMatch(/IC or passport/i)
    expect(
      validateRepresentative({ name: 'Ali Bin Abu', phone: '+60123456789', icNumber: '' }, { face: null, ic: blob }),
    ).toMatch(/face/i)
    expect(
      validateRepresentative({ name: 'Ali Bin Abu', phone: '+60123456789', icNumber: '' }, { face: blob, ic: null }),
    ).toMatch(/IC/i)
    expect(
      validateRepresentative(
        { name: 'Ali Bin Abu', phone: '+60 12-345 6789', icNumber: '900101-14-5555' },
        { face: blob, ic: blob },
      ),
    ).toBeNull()
  })
})
