import { NextResponse } from 'next/server'

// Public HitPay webhook pass-through to Django (/payments/webhook/hitpay/).
// Forwards the EXACT raw request bytes without JSON parsing/re-serialization
// so Django's HMAC-SHA256 verification against Hitpay-Signature succeeds.
// Intentionally omits X-Internal-Key so Django strictly enforces signature auth.
export async function POST(request: Request) {
  const djangoUrl = process.env.DJANGO_URL
  if (!djangoUrl) {
    console.error('HitPay webhook proxy: DJANGO_URL is not configured')
    return NextResponse.json({ error: 'Webhook upstream not configured' }, { status: 500 })
  }

  const rawBody = await request.arrayBuffer()
  const headers: Record<string, string> = {
    'Content-Type': request.headers.get('content-type') ?? 'application/json',
  }
  const signature = request.headers.get('hitpay-signature')
  if (signature) headers['Hitpay-Signature'] = signature
  const eventType = request.headers.get('hitpay-event-type')
  if (eventType) headers['Hitpay-Event-Type'] = eventType

  let upstream: Response
  try {
    upstream = await fetch(`${djangoUrl}/payments/webhook/hitpay/`, {
      method: 'POST',
      headers,
      body: rawBody,
      signal: AbortSignal.timeout(15_000),
    })
  } catch (err) {
    console.error('HitPay webhook proxy: failed to reach Django upstream', err)
    return NextResponse.json({ error: 'Upstream webhook unreachable' }, { status: 502 })
  }

  const body = await upstream.text()
  return new Response(body, {
    status: upstream.status,
    headers: {
      'Content-Type': upstream.headers.get('content-type') ?? 'application/json',
    },
  })
}
