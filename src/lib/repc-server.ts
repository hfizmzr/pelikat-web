import 'server-only'
import { createHash, randomBytes } from 'node:crypto'
import { NextResponse } from 'next/server'
import type { SupabaseClient, User } from '@supabase/supabase-js'
import { fetchDjangoApi } from '@/lib/django'
import { createClient } from '@/lib/supabase/server'
import { supabaseAdmin } from '@/lib/supabase/service-role'
import { getUserRole } from '@/lib/auth/requireRole'
import { findRegistrationByBibLoose } from '@/lib/registration-lookup'
import {
  REPC_CHECK_IN_RPC,
  REPC_SCANNER_TOKEN_HEADER,
  type RepcLinkStatus,
  type RepcMethod,
} from '@/lib/repc'

// ── scanner tokens ───────────────────────────────────────────────────────────
// 32 random bytes, base64url (43 chars). Only sha256(token) reaches the DB.
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/

export function generateScannerToken(): string {
  return randomBytes(32).toString('base64url')
}

export function hashScannerToken(token: string): string | null {
  if (!TOKEN_RE.test(token)) return null
  return createHash('sha256').update(token, 'utf8').digest('hex')
}

// ── who is scanning ──────────────────────────────────────────────────────────
export type ScannerSession = {
  tokenId: string
  eventId: string
  eventName: string
  eventDate: string | null
  label: string
  expiresAt: string
  shirtStock: { size: string; remaining: number }[]
}

export type RepcActor =
  | { kind: 'session'; supabase: SupabaseClient; user: User }
  | { kind: 'scanner'; tokenHash: string; session: ScannerSession }

const LINK_MESSAGES: Record<Exclude<RepcLinkStatus, 'valid'>, string> = {
  invalid: 'This scanner link is not valid.',
  expired: 'This scanner link has expired. Ask the organizer for a new one.',
  revoked: 'This scanner link was revoked by the organizer.',
  unavailable: 'This scanner link is no longer available.',
}

export function linkErrorResponse(status: Exclude<RepcLinkStatus, 'valid'>) {
  return NextResponse.json(
    { success: false, valid: false, link_status: status, message: LINK_MESSAGES[status] },
    { status: 401 }
  )
}

type SessionRow = {
  status: RepcLinkStatus
  token_id: string | null
  event_id: string | null
  event_name: string | null
  event_date: string | null
  label: string | null
  expires_at: string | null
  shirt_stock: { size: string; remaining: number }[] | null
}

/** Validates the X-Scanner-Token header. Returns the session or a 401 response. */
export async function loadScannerSession(
  token: string
): Promise<{ ok: true; tokenHash: string; session: ScannerSession } | { ok: false; response: NextResponse }> {
  const tokenHash = hashScannerToken(token)
  if (!tokenHash) return { ok: false, response: linkErrorResponse('invalid') }

  const { data, error } = await supabaseAdmin.rpc('repc_scanner_session', { p_token_hash: tokenHash })
  if (error) {
    console.error('repc_scanner_session RPC error:', error.message)
    return {
      ok: false,
      response: NextResponse.json({ success: false, valid: false, message: 'Could not check the scanner link' }, { status: 502 }),
    }
  }
  const row = (data?.[0] ?? null) as SessionRow | null
  if (!row || row.status !== 'valid' || !row.event_id || !row.token_id) {
    return { ok: false, response: linkErrorResponse(row && row.status !== 'valid' ? row.status : 'invalid') }
  }
  return {
    ok: true,
    tokenHash,
    session: {
      tokenId: row.token_id,
      eventId: row.event_id,
      eventName: row.event_name ?? 'Event',
      eventDate: row.event_date,
      label: row.label ?? '',
      expiresAt: row.expires_at ?? '',
      shirtStock: row.shirt_stock ?? [],
    },
  }
}

/**
 * REPC routes accept an organizer/admin session OR a scanner link token.
 * A request that carries the token header is always treated as a scanner
 * request, even if the browser also has a session cookie.
 */
export async function resolveRepcActor(
  request: Request
): Promise<{ ok: true; actor: RepcActor } | { ok: false; response: NextResponse }> {
  const token = request.headers.get(REPC_SCANNER_TOKEN_HEADER)
  if (token !== null) {
    const loaded = await loadScannerSession(token.trim())
    if (!loaded.ok) return loaded
    return { ok: true, actor: { kind: 'scanner', tokenHash: loaded.tokenHash, session: loaded.session } }
  }

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) {
    return { ok: false, response: NextResponse.json({ success: false, valid: false, message: 'Unauthorized' }, { status: 401 }) }
  }
  const role = getUserRole(user)
  if (role !== 'organizer' && role !== 'admin') {
    return { ok: false, response: NextResponse.json({ success: false, valid: false, message: 'Forbidden' }, { status: 403 }) }
  }
  return { ok: true, actor: { kind: 'session', supabase, user } }
}

/** Event a request may act on: the token's event, or the body's for sessions. */
export function actorEventId(actor: RepcActor, bodyEventId: string): string {
  return actor.kind === 'scanner' ? actor.session.eventId : bodyEventId
}

/** Client used for registration lookups. Scanner lookups are always filtered by the token's event. */
export function actorClient(actor: RepcActor): SupabaseClient {
  return actor.kind === 'scanner' ? supabaseAdmin : actor.supabase
}

// ── QR verification ──────────────────────────────────────────────────────────
type VerifyQrResponse = {
  valid?: boolean
  error?: string
  runner_id?: string
  event_id?: string
  bib_number?: string
}

export type VerifiedQr =
  | { ok: true; runnerId: string; bibNumber: string }
  | { ok: false; message: string; status: number }

/** A runner to check in. runnerId is null for an invited guest without an account (migration 105). */
export type ResolvedTarget =
  | { ok: true; runnerId: string | null; bibNumber: string }
  | { ok: false; message: string; status: number }

export async function verifyRepcQr(
  qrPayload: string,
  eventId: string,
  labels: { invalid?: string; otherEvent?: string; missing?: string; down?: string } = {}
): Promise<VerifiedQr> {
  let verified: VerifyQrResponse
  try {
    verified = await fetchDjangoApi('/ai/qr/verify', {
      method: 'POST',
      body: JSON.stringify({ qr_payload: qrPayload }),
    })
  } catch {
    return { ok: false, message: labels.down ?? 'Could not verify QR code', status: 502 }
  }
  if (!verified.valid) {
    return { ok: false, message: verified.error || labels.invalid || 'Invalid QR code', status: 200 }
  }
  if (verified.event_id !== eventId) {
    return { ok: false, message: labels.otherEvent ?? 'QR code belongs to a different event', status: 200 }
  }
  if (!verified.runner_id || !verified.bib_number) {
    return { ok: false, message: labels.missing ?? 'QR code is missing runner details', status: 200 }
  }
  return { ok: true, runnerId: verified.runner_id, bibNumber: verified.bib_number }
}

/**
 * The runner a request is about: a signed QR, or (organizer and admin sessions
 * only) a typed BIB. Part-timer links must always scan a QR.
 */
export async function resolveRepcTarget(
  actor: RepcActor,
  eventId: string,
  input: { qrPayload: string; bibNumber: string }
): Promise<ResolvedTarget> {
  if (input.qrPayload) return verifyRepcQr(input.qrPayload, eventId)
  if (actor.kind !== 'session') {
    return { ok: false, message: "Scan the runner's QR code to check them in", status: 403 }
  }

  const { data, error } = await findRegistrationByBibLoose(actor.supabase, eventId, input.bibNumber, 'runner_id, bib_number')
  if (error) {
    console.error('repc BIB lookup error:', { message: error.message, eventId, bib: input.bibNumber })
    return { ok: false, message: 'Could not look up this BIB. Try again.', status: 502 }
  }
  if (!data?.bib_number) {
    return { ok: false, message: `No runner with BIB ${input.bibNumber} in this event`, status: 200 }
  }
  return { ok: true, runnerId: data.runner_id, bibNumber: data.bib_number }
}

/** A typed BIB from a request field, trimmed and capped. */
export function bibFromField(value: unknown): string {
  return typeof value === 'string' ? value.trim().slice(0, 40) : ''
}

// ── RPC calls ────────────────────────────────────────────────────────────────
type CheckInArgs = {
  eventId: string
  runnerId: string | null
  bibNumber: string
  method: RepcMethod
  consentCode?: string | null
  collectorRegistrationId?: string | null
  representative?: Record<string, unknown> | null
  staffName?: string | null
}

type RpcResult = { data: unknown; error: { message: string; code?: string } | null }

/** Check in through the session RPC or the scanner RPC. */
export async function callRepcCheckIn(actor: RepcActor, args: CheckInArgs): Promise<RpcResult> {
  if (actor.kind === 'scanner') {
    return supabaseAdmin.rpc('repc_scanner_check_in', {
      p_token_hash: actor.tokenHash,
      p_runner_id: args.runnerId,
      p_bib_number: args.bibNumber,
      p_method: args.method,
      p_consent_code: args.consentCode ?? null,
      p_collector_registration_id: args.collectorRegistrationId ?? null,
      p_representative: args.representative ?? null,
      p_staff_name: args.staffName ?? null,
    })
  }
  const base = {
    p_event_id: args.eventId,
    p_runner_id: args.runnerId,
    p_bib_number: args.bibNumber,
    p_is_proxy: args.method !== 'self',
    p_consent_code: args.consentCode ?? null,
    p_collected_by: actor.user.email ?? actor.user.id,
  }
  // Self check-ins keep the original six-argument call shape.
  if (args.method === 'self') return actor.supabase.rpc(REPC_CHECK_IN_RPC, base)
  return actor.supabase.rpc(REPC_CHECK_IN_RPC, {
    ...base,
    p_method: args.method,
    p_collector_registration_id: args.collectorRegistrationId ?? null,
    p_representative: args.representative ?? null,
  })
}

export async function callRepcPreview(
  actor: RepcActor,
  args: { eventId: string; runnerId: string | null; bibNumber: string }
): Promise<RpcResult> {
  const params = { p_event_id: args.eventId, p_runner_id: args.runnerId, p_bib_number: args.bibNumber }
  if (actor.kind === 'scanner') {
    return supabaseAdmin.rpc('repc_preview_check_in', { ...params, p_token_hash: actor.tokenHash })
  }
  return actor.supabase.rpc('repc_preview_check_in', params)
}

/** A token revoked/expired between the session check and the RPC (SQLSTATE RS401). */
export function linkStatusFromRpcError(error: { message: string; code?: string } | null): Exclude<RepcLinkStatus, 'valid'> | null {
  if (!error || error.code !== 'RS401') return null
  if (/revoked/i.test(error.message)) return 'revoked'
  if (/expired/i.test(error.message)) return 'expired'
  if (/not valid/i.test(error.message)) return 'invalid'
  return 'unavailable'
}

export function staffNameFromBody(body: Record<string, unknown>): string | null {
  const value = typeof body.staff_name === 'string' ? body.staff_name.trim().slice(0, 60) : ''
  return value || null
}
