import { NextResponse, type NextRequest } from 'next/server'
import { DjangoApiError, fetchDjangoApi } from '@/lib/django'
import { createClient } from '@/lib/supabase/server'

const NO_STORE = { 'Cache-Control': 'no-store, private' }
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const TABLE: Record<string, string | undefined> = { checkout: 'merch_checkouts', order: 'merch_orders' }

const answer = (status: string | null, code = 200) =>
  NextResponse.json({ status }, { status: code, headers: NO_STORE })

// GET /api/merch/payment-status?kind=checkout|order&id=<uuid>
// HitPay's webhook can be late or lost, so while the row is pending this asks
// Django, which checks with HitPay and confirms a completed payment. A route
// and not a server action: actions run one at a time, so a slow check would
// hold up the Pay and Cancel buttons on the same page.
export async function GET(request: NextRequest) {
  const id = request.nextUrl.searchParams.get('id') ?? ''
  const table = TABLE[request.nextUrl.searchParams.get('kind') ?? '']
  if (!table || !UUID_RE.test(id)) return answer(null, 404)

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  // No redirect to /login: the page just asks again.
  if (!user) return answer(null, 401)

  // RLS: runners only see their own checkouts and orders
  const read = async () => {
    const { data } = await supabase.from(table).select('status').eq('id', id).maybeSingle()
    return (data as { status: string } | null)?.status ?? null
  }

  const status = await read()
  if (status !== 'pending') return answer(status, status ? 200 : 404)
  try {
    await fetchDjangoApi(`/payments/status?reference_number=${encodeURIComponent(id)}`)
  } catch (e) {
    // 404: no payment was started yet. Anything else: the next check tries again.
    if (!(e instanceof DjangoApiError && e.status === 404)) console.error('merch payment status failed:', e)
    return answer(status)
  }
  return answer(await read())
}
