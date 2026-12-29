// Covers: FR-71, NFR10 — public HitPay webhook raw-byte pass-through proxy

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { POST } from '@/app/api/webhooks/hitpay/route'

const originalDjangoUrl = process.env.DJANGO_URL
const originalInternalKey = process.env.INTERNAL_API_KEY
const MAX_BYTES = 256 * 1024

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

  it('rejects requests missing Hitpay-Signature with 403 before forwarding upstream', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')

    const res = await POST(
      new Request('https://pelikat.test/api/webhooks/hitpay', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      })
    )

    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({ error: 'Invalid signature' })
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('rejects oversized Content-Length requests with 413 before buffering or forwarding', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')

    const res = await POST(
      new Request('https://pelikat.test/api/webhooks/hitpay', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Hitpay-Signature': 'sig',
          'Content-Length': String(MAX_BYTES + 1),
        },
        body: '{}',
      })
    )

    expect(res.status).toBe(413)
    expect(await res.json()).toEqual({ error: 'Payload too large' })
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('rejects oversized streamed bodies without Content-Length with 413', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    const chunk = new Uint8Array(64 * 1024)
    let sent = 0
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent >= 5) {
          controller.close()
          return
        }
        sent += 1
        controller.enqueue(chunk)
      },
    })

    const res = await POST(
      new Request('https://pelikat.test/api/webhooks/hitpay', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Hitpay-Signature': 'sig',
        },
        body: stream,
        duplex: 'half',
      } as RequestInit)
    )

    expect(res.status).toBe(413)
    expect(await res.json()).toEqual({ error: 'Payload too large' })
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('accepts a streamed body at the exact 256 KiB limit', async () => {
    const exactChunk = new Uint8Array(MAX_BYTES)
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(exactChunk)
        controller.close()
      },
    })
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response('{"status":"ok"}', {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    )

    const res = await POST(
      new Request('https://pelikat.test/api/webhooks/hitpay', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Hitpay-Signature': 'sig',
        },
        body: stream,
        duplex: 'half',
      } as RequestInit)
    )

    expect(res.status).toBe(200)
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    expect((fetchSpy.mock.calls[0][1]?.body as ArrayBuffer).byteLength).toBe(MAX_BYTES)
  })

  it('rejects a streamed body exceeding 256 KiB even when Content-Length is understated', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    const oversizedChunk = new Uint8Array(MAX_BYTES + 1)
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(oversizedChunk)
        controller.close()
      },
    })

    const res = await POST(
      new Request('https://pelikat.test/api/webhooks/hitpay', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Hitpay-Signature': 'sig',
          'Content-Length': '100',
        },
        body: stream,
        duplex: 'half',
      } as RequestInit)
    )

    expect(res.status).toBe(413)
    expect(await res.json()).toEqual({ error: 'Payload too large' })
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('returns 400 when reading the client request stream fails', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    const failingStream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.error(new Error('client disconnect'))
      },
    })

    const res = await POST(
      new Request('https://pelikat.test/api/webhooks/hitpay', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Hitpay-Signature': 'sig',
        },
        body: failingStream,
        duplex: 'half',
      } as RequestInit)
    )

    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'Failed to read request body' })
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(consoleError).toHaveBeenCalled()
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
        headers: {
          'Content-Type': 'application/json',
          'Hitpay-Signature': 'sig',
        },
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
        headers: {
          'Content-Type': 'application/json',
          'Hitpay-Signature': 'sig',
        },
        body: '{}',
      })
    )

    expect(res.status).toBe(502)
    expect(await res.json()).toEqual({ error: 'Upstream webhook unreachable' })
    expect(consoleError).toHaveBeenCalled()
  })

  it('returns 502 when reading the upstream response body fails mid-stream', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const failingStream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.error(new Error('upstream connection reset'))
      },
    })
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(failingStream, {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    )

    const res = await POST(
      new Request('https://pelikat.test/api/webhooks/hitpay', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Hitpay-Signature': 'sig',
        },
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
        headers: {
          'Content-Type': 'application/json',
          'Hitpay-Signature': 'sig',
        },
        body: '{}',
      })
    )

    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: 'Webhook upstream not configured' })
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(consoleError).toHaveBeenCalled()
  })
})
