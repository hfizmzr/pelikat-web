import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { getUserRole } from '@/lib/auth/requireRole'

// POST /api/repc/scanner-tokens/:id/revoke — owner organizer or admin; idempotent.
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const role = getUserRole(user)
  if (role !== 'organizer' && role !== 'admin') return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

  const { data, error } = await supabase.rpc('repc_revoke_scanner_token', { p_token_id: id })
  if (error) return NextResponse.json({ error: 'Could not revoke the link' }, { status: 502 })
  if (data !== true) return NextResponse.json({ error: 'Link not found' }, { status: 404 })
  return NextResponse.json({ revoked: true })
}
