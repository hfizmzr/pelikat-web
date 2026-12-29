// Covers: FR-71, NFR10 — public HitPay webhook proxy → Django signature gate (non-destructive E2E)

import { createHmac } from 'crypto'
import { existsSync, readFileSync } from 'fs'
import { resolve } from 'path'
import { expect, test } from '@playwright/test'

function loadWebhookSalt(): string | undefined {
  if (process.env.HITPAY_WEBHOOK_SALT) return process.env.HITPAY_WEBHOOK_SALT
  const apiEnvPath = resolve(process.cwd(), '../pelikat-api/.env')
  if (!existsSync(apiEnvPath)) return undefined
  const line = readFileSync(apiEnvPath, 'utf-8')
    .split(/\r?\n/)
    .find((entry) => entry.startsWith('HITPAY_WEBHOOK_SALT='))
  if (!line) return undefined
  const value = line.slice('HITPAY_WEBHOOK_SALT='.length).trim()
  return value.replace(/^['"]|['"]$/g, '') || undefined
}

test.describe('HitPay webhook proxy (Next.js → Django)', () => {
  test('POST without Hitpay-Signature reaches Django and fails closed with 403', async ({ request }) => {
    const res = await request.post('/api/webhooks/hitpay', {
      maxRedirects: 0,
      headers: { 'Content-Type': 'application/json' },
      data: JSON.stringify({ id: 'e2e-missing-sig', status: 'completed' }),
    })
    expect(res.status()).toBe(403)
    expect(await res.json()).toEqual({ error: 'Invalid signature' })
  })

  test('POST with invalid Hitpay-Signature reaches Django and fails closed with 403', async ({ request }) => {
    const res = await request.post('/api/webhooks/hitpay', {
      maxRedirects: 0,
      headers: {
        'Content-Type': 'application/json',
        'Hitpay-Signature': 'deadbeef'.repeat(8),
        'Hitpay-Event-Type': 'payment_request.completed',
      },
      data: JSON.stringify({ id: 'e2e-bad-sig', status: 'completed' }),
    })
    expect(res.status()).toBe(403)
    expect(await res.json()).toEqual({ error: 'Invalid signature' })
  })

  test('GET is rejected with 405', async ({ request }) => {
    const res = await request.get('/api/webhooks/hitpay', { maxRedirects: 0 })
    expect(res.status()).toBe(405)
  })

  test('valid HMAC over raw non-JSON body passes signature verification and returns 400 Invalid JSON', async ({
    request,
  }) => {
    const salt = loadWebhookSalt()
    test.skip(!salt, 'HITPAY_WEBHOOK_SALT not available locally')

    const rawBody = 'not-json  { raw bytes preserved }'
    const signature = createHmac('sha256', salt!).update(rawBody).digest('hex')

    const res = await request.post('/api/webhooks/hitpay', {
      maxRedirects: 0,
      headers: {
        'Content-Type': 'application/json',
        'Hitpay-Signature': signature,
        'Hitpay-Event-Type': 'payment_request.completed',
      },
      data: Buffer.from(rawBody, 'utf-8'),
    })
    expect(res.status()).toBe(400)
    expect(await res.json()).toEqual({ error: 'Invalid JSON' })
  })
})
