import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { getUserRole } from '@/lib/auth/requireRole'
import { SCANNER_LINK_MAX_HOURS, type ScannerLinkRow } from '@/lib/repc'
import { generateScannerToken, hashScannerToken } from '@/lib/repc-server'

const LINK_COLUMNS = 'id, label, expires_at, revoked_at, last_used_at, scan_count, created_at'
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

async function organizerSession() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return { error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) }
  const role = getUserRole(user)
  if (role !== 'organizer' && role !== 'admin') {
    return { error: NextResponse.json({ error: 'Forbidden' }, { status: 403 }) }
  }
  return { supabase }
}

function appOrigin(request: Request) {
  return (
    process.env.NEXT_PUBLIC_TUNNEL_URL ||
    process.env.NEXT_PUBLIC_APP_URL ||
    new URL(request.url).origin
  ).replace(/\/$/, '')
}

// GET /api/repc/scanner-tokens?event_id=… → the event's links (RLS: own organizer / admin)
export async function GET(request: Request) {
  const session = await organizerSession()
  if ('error' in session) return session.error

  const eventId = new URL(request.url).searchParams.get('event_id') ?? ''
  if (!UUID_RE.test(eventId)) return NextResponse.json({ error: 'Missing event' }, { status: 400 })

  const { data, error } = await session.supabase
    .from('repc_scanner_tokens')
    .select(LINK_COLUMNS)
    .eq('event_id', eventId)
    .order('created_at', { ascending: false })
    .limit(100)

  if (error) return NextResponse.json({ error: 'Could not load scanner links' }, { status: 502 })
  return NextResponse.json({ links: (data ?? []) as ScannerLinkRow[] })
}

// POST {event_id, label, hours} → creates a link; the plaintext URL is returned once.
export async function POST(request: Request) {
  const session = await organizerSession()
  if ('error' in session) return session.error

  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
  const eventId = typeof body.event_id === 'string' ? body.event_id : ''
  const label = typeof body.label === 'string' ? body.label.trim() : ''
  const hours = typeof body.hours === 'number' ? body.hours : Number.NaN

  if (!UUID_RE.test(eventId)) return NextResponse.json({ error: 'Missing event' }, { status: 400 })
  if (!label || label.length > 60) {
    return NextResponse.json({ error: 'Give the link a name (up to 60 characters).' }, { status: 400 })
  }
  if (!Number.isFinite(hours) || hours < 0.25 || hours > SCANNER_LINK_MAX_HOURS) {
    return NextResponse.json({ error: 'A scanner link can last from 15 minutes to 7 days.' }, { status: 400 })
  }

  const token = generateScannerToken()
  const tokenHash = hashScannerToken(token)
  if (!tokenHash) return NextResponse.json({ error: 'Could not create the link' }, { status: 500 })

  // Stay just inside the database's 7-day cap (it is checked against its own clock).
  const ms = Math.min(hours * 3_600_000, SCANNER_LINK_MAX_HOURS * 3_600_000 - 60_000)
  const expiresAt = new Date(Date.now() + ms).toISOString()

  const { data, error } = await session.supabase.rpc('repc_create_scanner_token', {
    p_event_id: eventId,
    p_label: label,
    p_expires_at: expiresAt,
    p_token_hash: tokenHash,
  })
  if (error) return NextResponse.json({ error: error.message }, { status: 400 })

  const row = (data?.[0] ?? null) as Pick<ScannerLinkRow, 'id' | 'label' | 'expires_at' | 'created_at'> | null
  if (!row) return NextResponse.json({ error: 'Could not create the link' }, { status: 500 })

  return NextResponse.json(
    {
      link: { ...row, revoked_at: null, last_used_at: null, scan_count: 0 } satisfies ScannerLinkRow,
      url: `${appOrigin(request)}/repc/scan/${token}`,
    },
    { status: 201, headers: { 'Cache-Control': 'no-store' } }
  )
}
