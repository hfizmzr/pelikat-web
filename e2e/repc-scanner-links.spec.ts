// Covers: UC06, UC07 / FR-77, NFR04 headers on /repc/scan/[token], NFR05 revocation/invalid token, NFR13 representative proof form

import { test, expect } from '@playwright/test'
import { goto, keepDesktopView, login } from './helpers'

test.beforeEach(({ page }) => keepDesktopView(page))

const E3_ID = 'd0e5e000-0000-4000-8000-000000000023'
const ORGANIZER = 'klcityrunners@pelikat.test'
const SCAN_INVALID_PATH = '/repc/scan/invalid-token-e2e-check'
const SCAN_REVOKED_PATH = '/repc/scan/revoked-token-e2e-check'
const SCAN_VALID_PATH = '/repc/scan/valid-mock-token-e2e-check'

test.describe('Track 4 — NFR04 security headers on /repc/scan/[token]', () => {
  test('scanner link page returns no-referrer, noindex, and global hardening headers', async ({ request }) => {
    const response = await request.get(SCAN_INVALID_PATH)
    expect(response.status()).toBeLessThan(500)

    const headers = response.headers()
    expect(headers['referrer-policy']).toBe('no-referrer')
    expect(headers['x-robots-tag']).toContain('noindex')
    expect(headers['x-robots-tag']).toContain('nofollow')
    expect(headers['x-content-type-options']).toBe('nosniff')
    expect(headers['x-frame-options']).toBe('DENY')
    expect(headers['x-powered-by']).toBeUndefined()
  })
})

test.describe('Track 4 — NFR05 invalid, missing, and revoked scanner tokens', () => {
  test('scanner-session API rejects missing and invalid tokens with 401', async ({ request }) => {
    const missing = await request.get('/api/repc/scanner-session')
    expect(missing.status()).toBe(401)
    const missingBody = (await missing.json()) as { link_status?: string }
    expect(missingBody.link_status).toBe('invalid')

    const invalid = await request.get('/api/repc/scanner-session', {
      headers: { 'x-scanner-token': 'definitely-invalid-token-e2e' },
    })
    expect(invalid.status()).toBe(401)
    const invalidBody = (await invalid.json()) as { link_status?: string }
    expect(invalidBody.link_status).toBe('invalid')
  })

  test('scanner-tokens API rejects unauthenticated access with 401', async ({ request }) => {
    const response = await request.get(`/api/repc/scanner-tokens?event_id=${E3_ID}`)
    expect(response.status()).toBe(401)
  })

  test('public scanner page locks with invalid state for unknown token', async ({ page }) => {
    await goto(page, SCAN_INVALID_PATH)
    await expect(page.getByRole('heading', { name: 'This scanner link is not valid' })).toBeVisible({ timeout: 15000 })
  })

  test('public scanner page locks immediately when API reports revoked link', async ({ page }) => {
    await page.route('**/api/repc/scanner-session', async (route) => {
      await route.fulfill({
        status: 401,
        contentType: 'application/json',
        body: JSON.stringify({
          link_status: 'revoked',
          message: 'Revoked by organizer.',
        }),
      })
    })

    await goto(page, SCAN_REVOKED_PATH)
    await expect(page.getByRole('heading', { name: 'This scanner link was revoked' })).toBeVisible({ timeout: 15000 })
    await expect(page.getByText('Revoked by organizer.')).toBeVisible()
  })
})

test.describe('Track 4 — UC06, UC07 organizer scanner links & collection log', () => {
  test('check-in dashboard exposes Share scanner link dialog with duration presets', async ({ page }) => {
    await login(page, ORGANIZER)
    await goto(page, `/organizer/events/${E3_ID}/checkin`)

    await expect(page.getByRole('heading', { name: 'Check-in', exact: true })).toBeVisible({ timeout: 15000 })
    await page.getByRole('button', { name: 'Share scanner link' }).click()

    await expect(page.getByRole('heading', { name: 'Part-timer scanner links' })).toBeVisible({ timeout: 15000 })
    await expect(page.getByLabel('Link name')).toBeVisible()
    await expect(page.getByLabel('Valid for')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Create link' })).toBeVisible()

    // Check duration preset choices without creating a token in the DB.
    await page.getByLabel('Valid for').click()
    for (const preset of ['4 hours', '12 hours', '24 hours', 'Custom']) {
      await expect(page.getByRole('option', { name: preset, exact: true })).toBeVisible()
    }
    await page.keyboard.press('Escape')
  })

  test('organizer REPC page displays Collection log section', async ({ page }) => {
    await login(page, ORGANIZER)
    await goto(page, `/organizer/events/${E3_ID}/repc`)

    await expect(page.getByText('Collection log', { exact: true }).first()).toBeVisible({ timeout: 15000 })
    await expect(
      page.getByText('Who collected each race kit, and which staff member or scanner link handed it over. Latest 200.')
    ).toBeVisible()
  })
})

test.describe('Track 4 — NFR13 part-timer scanner UI & representative proof endpoint', () => {
  test('valid scanner session hides manual BIB search and shows staff name + shirt stock', async ({ page }) => {
    const expiresAt = new Date(Date.now() + 6 * 3_600_000).toISOString()
    await page.route('**/api/repc/scanner-session', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          link_status: 'valid',
          event: { id: E3_ID, name: 'Putrajaya Heritage Half Marathon', date: '2026-12-20T06:00:00Z' },
          label: 'Booth 1 - E2E',
          expires_at: expiresAt,
          shirt_stock: [
            { size: 'S', remaining: 10 },
            { size: 'M', remaining: 5 },
          ],
        }),
      })
    })

    await goto(page, SCAN_VALID_PATH)
    await expect(page.getByText('Putrajaya Heritage Half Marathon')).toBeVisible({ timeout: 15000 })
    await expect(page.getByText(/REPC scanner · Booth 1 - E2E/)).toBeVisible()
    await expect(page.getByLabel("Your name (shown in the organizer's log)")).toBeVisible()
    await expect(page.getByRole('region', { name: 'Shirts left' }).getByRole('listitem')).toHaveText(['S: 10', 'M: 5'])
    await expect(page.getByRole('button', { name: 'Scan runner QR' })).toBeVisible()
    await page.getByText('Someone else is collecting', { exact: true }).click()
    await expect(page.getByRole('button', { name: 'Scan collector QR' })).toBeVisible()
    // Part-timer links must never receive organizer manual BIB search.
    await expect(page.getByLabel('BIB number')).toHaveCount(0)
  })

  test('representative-check-in API rejects unauthenticated and invalid-token submissions', async ({ request }) => {
    const unauth = await request.post('/api/repc/representative-check-in', {
      multipart: {
        qr_payload: 'dummy-qr',
        name: 'Test Rep',
        phone: '0123456789',
      },
    })
    expect(unauth.status()).toBe(401)

    const invalidToken = await request.post('/api/repc/representative-check-in', {
      headers: { 'x-scanner-token': 'invalid-token-e2e' },
      multipart: {
        qr_payload: 'dummy-qr',
        name: 'Test Rep',
        phone: '0123456789',
      },
    })
    expect(invalidToken.status()).toBe(401)
  })
})
