// Covers: FR-20–FR-21 (UC05), FR-23–FR-24 (UC06), FR-37–FR-41 (UC08), FR-38–FR-39 (UC12), FR-54–FR-55, FR-57 (UC13), FR-69–FR-73 (UC16) — organizer & runner event journeys

import { test, expect, type Page } from '@playwright/test'
import { goto, keepDesktopView, login } from './helpers'

test.beforeEach(({ page }) => keepDesktopView(page))

/**
 * P4 partner journeys against the RUNNING prod stack (:3000, cloud Supabase).
 *
 * Seed ids pinned from supabase/seed.sql (same convention as
 * runner-journey.spec.ts / organizer-analytics.spec.ts). NOTE: the task recon
 * brief listed 00000000-… ids for E1/E9 — seed.sql (and every live spec) uses
 * the d0e5e000-… prefix, which is what's actually in the cloud DB:
 *   E1 …-21 = KL City Night Run 2026 (runner1 N10-001, photo + merch seed)
 *   E3 …-23 = Putrajaya Heritage Half (runner1 PH21-001, checked in)
 *   E9 …-29 = 100K New Year (runner1's upcoming paid registration — storefront)
 */
const E1_ID = 'd0e5e000-0000-4000-8000-000000000021'
const E3_ID = 'd0e5e000-0000-4000-8000-000000000023'
const E9_ID = 'd0e5e000-0000-4000-8000-000000000029'

const ORGANIZER = 'klcityrunners@pelikat.test'
const RUNNER = 'runner1@pelikat.test'

/**
 * Seed order numbers (seed.sql §12, PM-SEED001..004) rendered in the merch
 * hub Orders tab regardless of date drift.
 */
const SEED_ORDER = 'PM-SEED001'

/** The QR code is signed by pelikat-api, which a local web server may not have. */
async function skipWithoutQrService(page: Page) {
  const local = new URL(page.url()).hostname === 'localhost'
  const missing = await page.getByText(/^Secure QR (service|code)/).first().isVisible()
  test.skip(local && missing, 'pelikat-api is not running, so the bib has no QR code')
}

test.describe('Organizer: merch hub', () => {
  test('tabs, stat cards and seeded orders render for KL Night Run', async ({ page }) => {
    await login(page, ORGANIZER)
    await goto(page, `/organizer/merch?event=${E1_ID}`)

    await expect(page.getByRole('heading', { name: 'Merch', exact: true })).toBeVisible({ timeout: 15000 })
    for (const stat of ['Products', 'Low stock', 'Orders to fulfil', 'Revenue']) {
      // "Products" also matches the tab trigger — take the stat card hit.
      await expect(page.getByText(stat, { exact: true }).first()).toBeVisible()
    }
    for (const tab of ['Products', 'Inventory', 'Orders', 'Sales']) {
      await expect(page.getByRole('tab', { name: tab })).toBeVisible()
    }

    // Orders tab: status sub-filters, search box, seeded order row.
    await page.getByRole('tab', { name: 'Orders' }).click()
    const filterTabs = page.getByRole('tablist', { name: 'Filter orders by status' })
    await expect(filterTabs).toBeVisible({ timeout: 15000 })
    for (const filter of ['All', 'Pending', 'Confirmed', 'Ready', 'Collected', 'Shipped', 'Delivered', 'Cancelled']) {
      // Each filter shows its count, such as "All 4".
      await expect(filterTabs.getByRole('tab', { name: new RegExp(`^${filter}\\s*\\d+$`) })).toBeVisible()
    }
    await expect(page.getByLabel('Search orders')).toBeVisible()
    // Seeded order row (desktop table cell / mobile order card both expose a
    // per-row select checkbox with the same accessible name).
    await expect(page.getByRole('checkbox', { name: `Select ${SEED_ORDER}` })).toBeVisible({ timeout: 15000 })
  })
})

test.describe('Organizer: REPC check-in', () => {
  test('check-in dashboard renders and manual search never re-checks a checked-in BIB', async ({ page }) => {
    await login(page, ORGANIZER)
    await goto(page, `/organizer/events/${E3_ID}/checkin`)

    await expect(page.getByRole('heading', { name: 'Check-in', exact: true })).toBeVisible({ timeout: 15000 })
    // Headless has no camera: the dashboard must still offer manual search.
    await expect(page.getByLabel('BIB number')).toBeVisible()
    await expect(page.getByRole('radio', { name: 'Someone else is collecting' })).toBeVisible()

    // runner1's PH21-001 is already checked in (seed §E3): a manual search shows
    // the runner with a warning and offers no second check-in. No state change.
    await page.getByPlaceholder('Enter BIB number').fill('PH21-001')
    await page.getByPlaceholder('Enter BIB number').press('Enter')
    await expect(page.getByText('PH21-001', { exact: true }).first()).toBeVisible({ timeout: 15000 })
    await expect(page.getByText(/Already collected/)).toBeVisible()
    await expect(page.getByRole('button', { name: 'Confirm check-in' })).toHaveCount(0)
  })
})

test.describe('Organizer: photo management', () => {
  test('photo management page renders review tabs and upload affordance', async ({ page }) => {
    await login(page, ORGANIZER)
    await goto(page, `/organizer/events/${E1_ID}/photos`)

    await expect(page.getByText('Upload photos')).toBeVisible({ timeout: 15000 })
    await expect(
      page.getByText('Upload race photos. They are queued for AI tagging as soon as the upload finishes.')
    ).toBeVisible()
    for (const tab of ['Review queue', 'Gallery', 'Rejected']) {
      await expect(page.getByRole('tab', { name: tab })).toBeVisible()
    }
  })
})

test.describe('Runner: race photo gallery', () => {
  test('gallery shows the tagged photo with its actions and a working report flow', async ({ page }) => {
    await login(page, RUNNER)
    // Needs one of runner1's photos: the placeholder from supabase/seed.sql
    // (E1), or the real ones uploaded to E3. No photo at all is a failure.
    // Scoped to main: Next briefly keeps a hidden streamed copy outside it.
    const badge = page.getByRole('main').getByText(/BIB (N10|PH21)-001 · [1-9]\d* photos?/)
    let galleryPath = ''
    for (const eventId of [E1_ID, E3_ID]) {
      galleryPath = `/runner/events/${eventId}/gallery`
      await goto(page, galleryPath)
      await expect(page.getByRole('heading', { name: 'My photos' })).toBeVisible({ timeout: 15000 })
      await expect(badge.or(page.getByRole('main').getByText('No photos found yet'))).toBeVisible()
      if (await badge.isVisible()) break
    }
    await expect(badge).toBeVisible()
    // The grid shows photos only; the actions are in the viewer.
    await page.getByRole('button', { name: /^View photo 1 of/ }).click()
    await expect(page.getByRole('dialog', { name: 'Photo viewer' })).toBeVisible()

    const download = page.getByTitle('Download photo').first()
    const share = page.getByTitle('Share photo').first()
    await expect(download).toBeVisible()
    await expect(share).toBeVisible()
    if (galleryPath.includes(E1_ID)) {
      // The placeholder has no file behind it, so both stay disabled.
      await expect(download).toBeDisabled()
      await expect(share).toBeDisabled()
    }
    // The "not me" report affordance is enabled. Opening it is safe
    // (modal only) — verify the confirm dialog renders, then back out.
    const report = page.getByTitle('Not me? Send back to organizer review').first()
    await expect(report).toBeEnabled()
    await report.click()
    await expect(page.getByText('Send this photo back to review?')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Send to review' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Cancel' })).toBeVisible()
    // Reload instead of closing via Cancel to prove the report was NOT
    // submitted (photo badge/count unchanged below) without risking a submit.
    await goto(page, galleryPath)
    await expect(page.getByText('Send this photo back to review?')).toBeHidden()
    await expect(badge).toBeVisible()
  })
})

test.describe('Runner: digital BIB + proxy consent', () => {
  test('checked-in BIB page links to the proxy collection consent page', async ({ page }) => {
    await login(page, RUNNER)
    await goto(page, `/runner/events/${E3_ID}/bib`)

    await expect(page.getByText('Checked in').first()).toBeVisible({ timeout: 15000 })
    // The BIB number renders in two layouts (mobile card + desktop ticket).
    await expect(page.getByText('PH21-001').first()).toBeVisible()

    // Navigate to the consent page but DO NOT generate/consume a code.
    await page.getByRole('link', { name: 'Generate proxy collection code' }).click()
    await page.waitForURL((url) => url.pathname.endsWith('/bib/consent'), { timeout: 15000 })
    await expect(page.getByRole('heading', { name: 'Proxy collection' })).toBeVisible({ timeout: 15000 })
    // Either state is valid: no code yet → "Generate code"; active code → "Generate new code".
    await expect(page.getByRole('button', { name: /Generate (new )?code/ })).toBeVisible()
  })
})

test.describe('Runner: dashboard → digital BIB navigation (FR-38)', () => {
  test('runner navigates Home → Explore → event → View Bib Number → BIB card + QR', async ({ page }) => {
    await login(page, RUNNER)
    await goto(page, '/runner')

    // Bottom nav pill: Explore → /runner/events.
    await page.getByRole('link', { name: 'Explore' }).click()
    await page.waitForURL((url) => url.pathname === '/runner/events', { timeout: 15000 })

    // E3's seed date ("tomorrow" at seed time) has drifted into the past on
    // the cloud stack, so the default Upcoming tab hides it — switch to All.
    await page.getByRole('link', { name: 'All', exact: true }).click()
    await page.waitForURL((url) => url.searchParams.get('period') === 'all', { timeout: 15000 })

    // E3 (physical, checked-in PH21-001) card under "Your registered events".
    await page.getByRole('link', { name: /Putrajaya Heritage Half Marathon/ }).first().click()
    await page.waitForURL((url) => url.pathname === `/runner/events/${E3_ID}`, { timeout: 15000 })

    // The themed bib label for E3 (Hidden Village preset) does not override
    // the platform bib_label, so the CTA copy is the default 'View Bib Number'.
    await page.getByRole('link', { name: 'View Bib Number' }).click()
    await page.waitForURL((url) => url.pathname.endsWith('/bib'), { timeout: 15000 })

    await expect(page.getByText('PH21-001').first()).toBeVisible({ timeout: 15000 })
    // Server-rendered secure QR: an inline <svg>.
    await skipWithoutQrService(page)
    await expect(page.locator('[data-bib-qr] svg').first()).toBeVisible()
  })
})

test.describe('Runner: race-day schedule card (FR-54)', () => {
  test('seeded times render on E3 event + bib pages; all-NULL virtual event shows TBA', async ({ page }) => {
    await login(page, RUNNER)

    // E3 Putrajaya Heritage Half: 05:30 / 06:00 / 10:30 (seed §17).
    // Time-text locators take .first(): both the event page and the BIB page
    // render the same card, and route-transition overlap can briefly keep
    // both copies in the DOM (same strict-mode pattern as 66da594).
    await goto(page, `/runner/events/${E3_ID}`)
    await expect(page.getByRole('heading', { name: 'Race-day schedule' }).first()).toBeVisible({ timeout: 15000 })
    await expect(page.getByText('5:30 AM').first()).toBeVisible()
    await expect(page.getByText('6:00 AM').first()).toBeVisible()
    await expect(page.getByText('10:30 AM').first()).toBeVisible()
    // The legacy hardcoded hero copy is gone — the card replaced it.
    await expect(page.getByText('Starts at 6:00 AM')).toHaveCount(0)

    // Same data source on the BIB pass (offline companion).
    await goto(page, `/runner/events/${E3_ID}/bib`)
    await expect(page.getByRole('heading', { name: 'Race-day schedule' }).first()).toBeVisible({ timeout: 15000 })
    await expect(page.getByText('5:30 AM').first()).toBeVisible()

    // E9 (100K New Year Virtual): all three columns NULL → single TBA line.
    await goto(page, `/runner/events/${E9_ID}`)
    await expect(page.getByRole('heading', { name: 'Race-day schedule' }).first()).toBeVisible({ timeout: 15000 })
    await expect(page.getByText('Schedule to be announced').first()).toBeVisible()
  })
})

test.describe('Runner: storefront order journey (E9)', () => {
  test('organizer lists a product, runner checks out, order appears and is cancelled', { tag: '@writes' }, async ({ page }) => {
    // Six server-rendered page loads + two logins — Mobile Safari hydration
    // needs more than the default 30s budget.
    test.setTimeout(90_000)
    const productName = `P4 E2E Tee ${Date.now()}`
    // Future Malaysia time (UTC+8) in YYYY-MM-DDTHH:mm so the product stays open
    // regardless of event_date drift.
    const orderDeadline = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000 + 8 * 60 * 60 * 1000)
      .toISOString()
      .slice(0, 16)

    // 1) Organizer creates a single-SKU product with stock and deadline on E9.
    await login(page, ORGANIZER)
    await goto(page, `/organizer/merch?event=${E9_ID}`)
    // Header + tab-panel both render an Add Product dialog trigger.
    await page.getByRole('button', { name: 'Add product' }).first().click()
    await expect(page.getByRole('heading', { name: 'Create product' })).toBeVisible({ timeout: 15000 })
    await page.locator('#merch-name').fill(productName)
    await page.locator('#merch-price').fill('25')
    await page.locator('#merch-deadline').fill(orderDeadline)
    await page.getByRole('spinbutton', { name: 'Stock', exact: true }).fill('10')
    await page.getByRole('button', { name: 'Create product' }).click()
    await expect(page.getByText('Product created')).toBeVisible({ timeout: 15000 })
    await expect(page.getByText(productName).first()).toBeVisible({ timeout: 15000 })

    // 2) Runner shops: event merch redirects to unified marketplace (?event=E9)
    // → product sheet → add to cart → checkout.
    await login(page, RUNNER)
    await goto(page, `/runner/events/${E9_ID}/merch`)
    await page.waitForURL(
      (url) => url.pathname === '/runner/merch' && url.searchParams.get('event') === E9_ID,
      { timeout: 15000 }
    )
    await expect(page.getByRole('heading', { name: 'Merch store' })).toBeVisible({ timeout: 15000 })
    await page.getByRole('button', { name: new RegExp(productName) }).click()
    const sheet = page.getByRole('dialog')
    await expect(sheet).toBeVisible({ timeout: 15000 })
    await sheet.getByRole('button', { name: 'Add to cart · RM 25.00' }).click()
    await page.getByRole('link', { name: /1 item/ }).click()
    await page.waitForURL((url) => url.pathname.endsWith('/merch/checkout'), { timeout: 15000 })
    await expect(page.getByText(productName)).toBeVisible({ timeout: 15000 })

    // 3) Reserve the order ("Proceed to payment" always leaves /checkout:
    // either the payment provider page, or /runner/merch/checkouts/<id> on failure).
    await page.getByRole('button', { name: 'Proceed to payment' }).click()
    await page.waitForURL(
      (url) => !url.pathname.endsWith('/merch/checkout'),
      { timeout: 20000 }
    )

    // 4) Order shows up under "My merch orders" as awaiting payment.
    await goto(page, '/runner/merch/orders')
    await expect(page.getByRole('heading', { name: 'My merch orders' })).toBeVisible({ timeout: 15000 })
    await page.getByRole('link', { name: new RegExp(productName) }).first().click()
    await page.waitForURL((url) => url.pathname.startsWith('/runner/merch/orders/'), { timeout: 15000 })
    await expect(page.getByText('Awaiting payment').first()).toBeVisible({ timeout: 15000 })

    // 5) Cleanup: cancel the pending checkout/order so no stray state is left.
    // Track 3 orders belong to a checkout, so the order page links to the
    // checkout page ("Go to checkout to pay") where "Cancel checkout" lives.
    const goToCheckout = page.getByRole('link', { name: 'Go to checkout to pay' })
    if (await goToCheckout.isVisible()) {
      await goToCheckout.click()
      await page.waitForURL((url) => url.pathname.startsWith('/runner/merch/checkouts/'), { timeout: 15000 })
      await page.getByRole('button', { name: 'Cancel checkout' }).click()
      await expect(page.getByText('Checkout cancelled').first()).toBeVisible({ timeout: 15000 })
    } else {
      await page.getByRole('button', { name: 'Cancel order' }).click()
      await expect(page.getByText('Cancelled').first()).toBeVisible({ timeout: 15000 })
    }

    // 6) Cleanup: hide OUR product again so the E9 storefront is empty for
    // other specs (deletion is blocked once an order — even cancelled —
    // references the variant). Scope to the product's own card: with several
    // grid entries, a bare first() would hide the wrong one.
    await login(page, ORGANIZER)
    await goto(page, `/organizer/merch?event=${E9_ID}`)
    // The second organizer sign-in can flake under parallel suite load
    // (Supabase auth latency past the helper's 15s) — retry once.
    if (new URL(page.url()).pathname === '/login') {
      await login(page, ORGANIZER)
      await goto(page, `/organizer/merch?event=${E9_ID}`)
    }
    const myCard = page
      .getByRole('article')
      .filter({ has: page.getByRole('heading', { name: productName }) })
    await myCard.getByLabel('Hide from store').click()
    await expect(myCard.getByLabel('Show in store')).toBeVisible({ timeout: 15000 })
  })
})

test.describe('Security: unauthenticated access', () => {
  test('protected organizer/admin/runner pages redirect to login', async ({ page }) => {
    for (const path of ['/organizer', '/admin', '/runner/events']) {
      await goto(page, path)
      await page.waitForURL((url) => url.pathname === '/login', { timeout: 10000 })
      expect(page.url()).toContain('/login')
    }
  })
})

test.describe('Offline BIB access (FR-39/NFR03)', () => {
  // WebKit/Safari-only honest skip: Playwright's WebKit does not replay a
  // service-worker-cached navigation on an offline reload (documented
  // WebKit SW limitation hit in earlier recon) — the cached document is not
  // consulted for navigation requests, so the offline reload fails there.
  // Chromium, Mobile Chrome and Firefox exercise the real flow below.
  test.skip(({ browserName }) => browserName === 'webkit', 'WebKit offline reload behind SW: cached navigation not served (documented limitation)')

  test('runner can reload their digital BIB while offline (SW NetworkFirst cache)', async ({ page, context }) => {
    test.setTimeout(120_000)

    // Online visit 1: login + let the SW install/activate (skipWaiting).
    await login(page, RUNNER)
    await goto(page, `/runner/events/${E3_ID}/bib`)
    await expect(page.getByText('PH21-001').first()).toBeVisible({ timeout: 15000 })
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => {}))

    // Online visit 2: now SW-controlled → NetworkFirst caches the document.
    await page.reload()
    await expect(page.getByText('PH21-001').first()).toBeVisible({ timeout: 15000 })
    // Deterministic gate: wait until the SW actually wrote the navigation
    // response into its 'bib-pages' Cache API entry (no sleeps).
    // Only a page with its QR code is saved.
    await skipWithoutQrService(page)
    await expect
      .poll(
        () => page.evaluate(async () => Boolean(await (await caches.open('bib-pages')).match(location.pathname))),
        { timeout: 20000 }
      )
      .toBe(true)

    // Offline reload — the BIB pass renders from the SW cache.
    await context.setOffline(true)
    await page.reload()
    await expect(page.getByText('PH21-001').first()).toBeVisible({ timeout: 15000 })
    await expect(page.locator('[data-bib-qr] svg').first()).toBeVisible()
    await expect(page.getByText('Checked in').first()).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Race-day schedule' })).toBeVisible()
  })
})
