import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { getUserRole } from '@/lib/auth/requireRole'
import { getDjangoConfig } from '@/lib/django'

const NO_STORE = { 'Cache-Control': 'no-store, private', 'Referrer-Policy': 'no-referrer' }

// GET /api/repc/proofs/:collectionId/(face|ic) — organizer of the event or admin.
// Never available to scanner links. Each view is audited by repc_proof_path.
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ collectionId: string; kind: string }> }
) {
  const { collectionId, kind } = await params
  if (kind !== 'face' && kind !== 'ic') {
    return NextResponse.json({ error: 'Not found' }, { status: 404 })
  }

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const role = getUserRole(user)
  if (role !== 'organizer' && role !== 'admin') return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

  const { data, error } = await supabase.rpc('repc_proof_path', { p_collection_id: collectionId, p_kind: kind })
  if (error) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const row = (data?.[0] ?? null) as { registration_id: string; path: string | null; purged: boolean } | null
  if (!row) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  if (row.purged || !row.path) {
    return NextResponse.json({ error: 'Proof deleted (PDPA, 30 days after the event)' }, { status: 410 })
  }

  let response: Response
  try {
    const { djangoUrl, internalApiKey } = getDjangoConfig()
    response = await fetch(`${djangoUrl}/ai/documents/repc-proof/view`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Internal-Key': internalApiKey },
      body: JSON.stringify({ registration_id: row.registration_id, path: row.path }),
      signal: AbortSignal.timeout(15_000),
    })
  } catch {
    return NextResponse.json({ error: 'Proof service unavailable' }, { status: 502 })
  }
  if (!response.ok) {
    return NextResponse.json({ error: 'Proof could not be loaded' }, { status: response.status === 404 ? 404 : 502 })
  }

  const contentType = response.headers.get('content-type') ?? ''
  if (!/^image\/(jpeg|png|webp)$/.test(contentType)) {
    return NextResponse.json({ error: 'Proof could not be loaded' }, { status: 502 })
  }
  return new Response(await response.arrayBuffer(), {
    status: 200,
    headers: { ...NO_STORE, 'Content-Type': contentType, 'Content-Disposition': 'inline' },
  })
}
