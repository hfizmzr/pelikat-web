// Covers: FR-71, NFR10 — public HitPay webhook raw-byte pass-through proxy

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { POST } from '@/app/api/webhooks/hitpay/route'

const originalDjangoUrl = process.env.DJANGO_URL
const originalInternalKey = process.env.INTERNAL_API_KEY

beforeEach(() => {
  vi.restoreAllMocks()
  process.env.DJANGO_URL = 'http://api:8000'
  process.env.INTERNAL_API_KEY = 'super-secret-internal-key'
})

afterEach(() => {
  if (originalDjangoUrl === undefined) delete process.env.DJANGO_URL
  else process.env.DJANGO_URL = originalDjangoUrl
  if (originalInternalKey === undefined) delete process.env.INTERNAL_API_KEY
  else process.env.INTERNAL_API_KEY = originalInternalKey
})

describe('Integration: POST /api/webhooks/hitpay', () => {
  it('forwards exact raw bytes and HitPay headers without X-Internal-Key', async () => {
    // Deliberate irregular JSON spacing so any parse/re-stringify would alter bytes.
    const rawPayload = '{  "id": "pr-123",\n   "status": "completed"  }'
    const encoder = new TextEncoder()
    const rawBytes = encoder.encode(rawPayload)

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ status: 'ok' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    )

    const res = await POST(
      new Request('https://pelikat.test/api/webhooks/hitpay', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Hitpay-Signature': 'abc123def456',
          'Hitpay-Event-Type': 'payment_request.completed',
        },
        body: rawBytes,
      })
    )

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ status: 'ok' })

    expect(fetchSpy).toHaveBeenCalledTimes(1)
    const [url, init] = fetchSpy.mock.calls[0]
    expect(url).toBe('http://api:8000/payments/webhook/hitpay/')
    expect(init?.method).toBe('POST')

    const forwardedBody = new TextDecoder().decode(init?.body as ArrayBuffer)
    expect(forwardedBody).toBe(rawPayload)

    const headers = init?.headers as Record<string, string>
    expect(headers['Content-Type']).toBe('application/json')
    expect(headers['Hitpay-Signature']).toBe('abc123def456')
    expect(headers['Hitpay-Event-Type']).toBe('payment_request.completed')
    expect(headers['X-Internal-Key']).toBeUndefined()
    expect(headers['x-internal-key']).toBeUndefined()
  })

  it.each([
    [200, '{"status":"ok"}'],
    [400, '{"error":"Invalid JSON"}'],
    [403, '{"error":"Invalid signature"}'],
  ])('passes through upstream HTTP %i status and body verbatim', async (status, body) => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(body, {
        status,
        headers: { 'Content-Type': 'application/json' },
      })
    )

    const res = await POST(
      new Request('https://pelikat.test/api/webhooks/hitpay', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      })
    )

    expect(res.status).toBe(status)
    expect(await res.text()).toBe(body)
  })

  it('returns 502 when Django upstream is unreachable so HitPay retries', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('connect ECONNREFUSED'))

    const res = await POST(
      new Request('https://pelikat.test/api/webhooks/hitpay', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      })
    )

    expect(res.status).toBe(502)
    expect(await res.json()).toEqual({ error: 'Upstream webhook unreachable' })
    expect(consoleError).toHaveBeenCalled()
  })

  it('returns 500 when DJANGO_URL is not configured', async () => {
    delete process.env.DJANGO_URL
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const fetchSpy = vi.spyOn(globalThis, 'fetch')

    const res = await POST(
      new Request('https://pelikat.test/api/webhooks/hitpay', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      })
    )

    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: 'Webhook upstream not configured' })
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(consoleError).toHaveBeenCalled()
  })
})
