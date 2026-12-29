import { NextResponse } from 'next/server'

const MAX_WEBHOOK_BODY_BYTES = 256 * 1024 // 256 KiB

async function readBoundedBody(request: Request, limit: number): Promise<ArrayBuffer | null> {
  if (!request.body) return new ArrayBuffer(0)

  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0

  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > limit) {
        await reader.cancel().catch(() => {})
        return null
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }

  const combined = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    combined.set(chunk, offset)
    offset += chunk.byteLength
  }
  return combined.buffer
}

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

  const signature = request.headers.get('hitpay-signature')
  if (!signature) {
    return NextResponse.json({ error: 'Invalid signature' }, { status: 403 })
  }

  const contentLength = request.headers.get('content-length')
  if (contentLength) {
    const parsed = Number(contentLength)
    if (Number.isFinite(parsed) && parsed > MAX_WEBHOOK_BODY_BYTES) {
      return NextResponse.json({ error: 'Payload too large' }, { status: 413 })
    }
  }

  let rawBody: ArrayBuffer | null
  try {
    rawBody = await readBoundedBody(request, MAX_WEBHOOK_BODY_BYTES)
  } catch (err) {
    console.error('HitPay webhook proxy: failed to read request body', err)
    return NextResponse.json({ error: 'Failed to read request body' }, { status: 400 })
  }
  if (rawBody === null) {
    return NextResponse.json({ error: 'Payload too large' }, { status: 413 })
  }

  const headers: Record<string, string> = {
    'Content-Type': request.headers.get('content-type') ?? 'application/json',
    'Hitpay-Signature': signature,
  }
  const eventType = request.headers.get('hitpay-event-type')
  if (eventType) headers['Hitpay-Event-Type'] = eventType

  try {
    const upstream = await fetch(`${djangoUrl}/payments/webhook/hitpay/`, {
      method: 'POST',
      headers,
      body: rawBody,
      signal: AbortSignal.timeout(15_000),
    })
    const body = await upstream.text()
    return new Response(body, {
      status: upstream.status,
      headers: {
        'Content-Type': upstream.headers.get('content-type') ?? 'application/json',
      },
    })
  } catch (err) {
    console.error('HitPay webhook proxy: failed to reach Django upstream', err)
    return NextResponse.json({ error: 'Upstream webhook unreachable' }, { status: 502 })
  }
}
