import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { supabaseAdmin } from '@/lib/supabase/service-role'
import { ORIGINALS_BUCKET } from '@/lib/photos'

const NO_STORE = { 'Cache-Control': 'no-store, private', 'Referrer-Policy': 'no-referrer' }
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const SIGNED_SECONDS = 60

// GET /api/photos/:photoId/hd — Track 5 (FR-79, NFR07). The runner's own
// session asks photo_hd_download_path, which checks the unlock (single,
// bundle credit or all-pack) and audits the download. Only then does the
// service role sign the clean original for 60 seconds, as a download.
// Runners never get storage access to race-photos themselves.
export async function GET(_request: Request, { params }: { params: Promise<{ photoId: string }> }) {
  const { photoId } = await params
  if (!UUID_RE.test(photoId)) return NextResponse.json({ error: 'Not found' }, { status: 404, headers: NO_STORE })

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: NO_STORE })

  const { data: path, error } = await supabase.rpc('photo_hd_download_path', { p_photo_id: photoId })
  if (error) {
    const status = error.code === '42501' ? 403 : error.code === '22023' ? 410 : 404
    return NextResponse.json({ error: error.message }, { status, headers: NO_STORE })
  }
  if (typeof path !== 'string' || !path) {
    return NextResponse.json({ error: 'Not found' }, { status: 404, headers: NO_STORE })
  }

  const fileName = `pelikat-hd-${photoId.slice(0, 8)}.${path.split('.').pop()?.toLowerCase() || 'jpg'}`
  const { data: signed, error: signError } = await supabaseAdmin.storage
    .from(ORIGINALS_BUCKET)
    .createSignedUrl(path, SIGNED_SECONDS, { download: fileName })
  if (signError || !signed?.signedUrl) {
    console.error('HD photo signing failed:', signError?.message)
    return NextResponse.json({ error: 'The HD photo could not be prepared' }, { status: 502, headers: NO_STORE })
  }

  return new Response(null, { status: 302, headers: { ...NO_STORE, Location: signed.signedUrl } })
}
