// Covers: UC05, UC13 / FR-76, FR-78 — photo store pricing, Pelikat pool, and runner HD unlock gallery

import { test, expect } from '@playwright/test'
import { goto, keepDesktopView, login } from './helpers'

test.beforeEach(({ page }) => keepDesktopView(page))

const E1_ID = 'd0e5e000-0000-4000-8000-000000000021'
const ADMIN = 'admin1@pelikat.test'
const ORGANIZER = 'klcityrunners@pelikat.test'
const RUNNER = 'runner1@pelikat.test'

test.describe('Track 5 — Organizer HD photo pricing panel (UC05 / FR-78)', () => {
  test('photo management page renders HD photo sales panel and Pelikat fee notice', async ({ page }) => {
    await login(page, ORGANIZER)
    await goto(page, `/organizer/events/${E1_ID}/photos`)

    await expect(page.getByRole('heading', { name: 'Photo management' })).toBeVisible({ timeout: 15000 })
    await expect(page.getByText('HD photo sales', { exact: true }).first()).toBeVisible()
    await expect(page.locator('#single-organizer').first()).toBeVisible()
    await expect(page.getByText('Bundles', { exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Add bundle' })).toBeVisible()
    await expect(page.getByText(/Pelikat fee:/)).toBeVisible()
    await expect(page.getByRole('button', { name: 'Save prices' })).toBeVisible()
  })

  test('adding and removing a draft bundle stays local without saving', async ({ page }) => {
    await login(page, ORGANIZER)
    await goto(page, `/organizer/events/${E1_ID}/photos`)

    await expect(page.getByRole('button', { name: 'Add bundle' })).toBeVisible({ timeout: 15000 })
    const initialNames = await page.getByLabel('Bundle name').count()

    await page.getByRole('button', { name: 'Add bundle' }).click()
    await expect(page.getByLabel('Bundle name')).toHaveCount(initialNames + 1)
    await expect(page.getByLabel('Photos in bundle')).toHaveCount(initialNames + 1)
    await expect(page.getByLabel('Bundle price (RM)')).toHaveCount(initialNames + 1)

    // Remove the newly added draft bundle so no state is saved.
    const lastRemoveBtn = page.getByRole('button', { name: /^Remove / }).last()
    await lastRemoveBtn.click()
    await expect(page.getByLabel('Bundle name')).toHaveCount(initialNames)
  })
})

test.describe('Track 5 — Admin Pelikat photo pool (UC05 / FR-77, FR-78)', () => {
  test('admin event photos page renders owner stats, uploader, and Pelikat HD pricing', async ({ page }) => {
    await login(page, ADMIN)
    await goto(page, `/admin/events/${E1_ID}/photos`)

    await expect(page.getByText(/Pelikat photos · organized by/)).toBeVisible({ timeout: 15000 })
    for (const card of ['Pelikat photos', 'Organizer photos', 'Third-party photos']) {
      await expect(page.getByText(card, { exact: true }).first()).toBeVisible()
    }

    await expect(page.getByText('Upload photos', { exact: true }).first()).toBeVisible()
    await expect(page.getByText('Processing batches', { exact: true }).first()).toBeVisible()
    await expect(page.getByText('HD prices · Pelikat photos', { exact: true }).first()).toBeVisible()
    await expect(page.locator('#single-pelikat')).toBeVisible()
    await expect(
      page.getByText('Pelikat photo sales are Pelikat revenue; the organizer gets no share.')
    ).toBeVisible()
    await expect(page.getByRole('button', { name: 'Save prices' })).toBeVisible()
  })

  test('non-admin organizer is redirected away from admin event photos page', async ({ page }) => {
    await login(page, ORGANIZER)
    await goto(page, `/admin/events/${E1_ID}/photos`)
    await page.waitForURL((url) => !url.pathname.startsWith('/admin/events/'), { timeout: 15000 })
    expect(new URL(page.url()).pathname.startsWith('/admin/events/')).toBe(false)
  })
})

test.describe('Track 5 — Runner photo gallery & HD access control (UC13 / FR-76, FR-78)', () => {
  test('runner gallery shows bib badge, photo count, and watermarked/HD action state', async ({ page }) => {
    await login(page, RUNNER)
    await goto(page, `/runner/events/${E1_ID}/gallery`)

    await expect(page.getByRole('heading', { name: 'My photos' })).toBeVisible({ timeout: 15000 })
    // Scoped to main: Next briefly keeps a hidden streamed copy outside it.
    const main = page.getByRole('main')
    const bibBadge = main.getByText('BIB N10-001')
    const emptyState = main.getByText('No photos found yet')
    await expect(bibBadge.or(emptyState)).toBeVisible()
    if (await bibBadge.isVisible()) {
      await expect(main.getByText(/\d+ photo(s)?/).first()).toBeVisible()
      // The grid shows photos only; the actions are in the viewer.
      await page.getByRole('button', { name: /^View photo 1 of/ }).click()
      await expect(page.getByRole('dialog', { name: 'Photo viewer' })).toBeVisible()
      await expect(page.getByTitle('Download photo')).toBeVisible()
    }
  })

  test('HD photo download endpoint rejects unauthenticated requests', async ({ request }) => {
    const response = await request.get('/api/photos/d0e5e000-0000-4000-8000-000000000001/hd', {
      maxRedirects: 0,
    })
    expect([401, 302, 307]).toContain(response.status())
  })
})
