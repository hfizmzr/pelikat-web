// Covers: UC08, UC16 / FR-37–41, FR-69–73 — unified merch marketplace & organizer hub

import { test, expect } from '@playwright/test'
import { goto, keepDesktopView, login } from './helpers'

test.beforeEach(({ page }) => keepDesktopView(page))

const E1_ID = 'd0e5e000-0000-4000-8000-000000000021'
const ORGANIZER = 'klcityrunners@pelikat.test'
const RUNNER = 'runner1@pelikat.test'
const SEED_ORDER = 'PM-SEED001'

test.describe('Track 3 — Runner unified merch marketplace (FR-69–FR-73)', () => {
  test('marketplace renders cross-organizer header, filters, and orders link', async ({ page }) => {
    await login(page, RUNNER)
    await goto(page, '/runner/merch')

    await expect(page.getByRole('heading', { name: 'Merch store' })).toBeVisible({ timeout: 15000 })
    await expect(page.getByText('From every Pelikat organizer')).toBeVisible()

    // Marketplace filters: Seller, Event, Get it by (fulfillment mode).
    await expect(page.getByLabel('Seller')).toBeVisible()
    await expect(page.getByLabel('Event')).toBeVisible()
    await expect(page.getByLabel('Get it by')).toBeVisible()

    // Navigate to order history via header action link.
    await page.getByRole('link', { name: 'My merch orders' }).click()
    await page.waitForURL((url) => url.pathname === '/runner/merch/orders', { timeout: 15000 })
    await expect(page.getByRole('heading', { name: 'My merch orders' })).toBeVisible({ timeout: 15000 })
  })

  test('fulfillment filter updates URL query parameters', async ({ page }) => {
    await login(page, RUNNER)
    await goto(page, '/runner/merch')
    await expect(page.getByRole('heading', { name: 'Merch store' })).toBeVisible({ timeout: 15000 })

    const fulfillment = page.getByLabel('Get it by')
    await fulfillment.click()
    await page.getByRole('option', { name: 'Pickup at REPC', exact: true }).click()
    await page.waitForURL((url) => url.searchParams.get('fulfillment') === 'pickup', { timeout: 15000 })

    await fulfillment.click()
    await page.getByRole('option', { name: 'Delivery', exact: true }).click()
    await page.waitForURL((url) => url.searchParams.get('fulfillment') === 'delivery', { timeout: 15000 })

    await fulfillment.click()
    await page.getByRole('option', { name: 'Pickup or delivery', exact: true }).click()
    await page.waitForURL((url) => !url.searchParams.has('fulfillment'), { timeout: 15000 })
  })

  test('checkout page loads cleanly when opened directly', async ({ page }) => {
    await login(page, RUNNER)
    await goto(page, '/runner/merch/checkout')
    await expect(page.getByRole('heading', { name: 'Checkout' })).toBeVisible({ timeout: 15000 })
  })
})

test.describe('Track 3 — Organizer unified merch hub (FR-37–FR-41)', () => {
  test('merch hub exposes tabs, stats, and create-product dialog fields', async ({ page }) => {
    await login(page, ORGANIZER)
    await goto(page, `/organizer/merch?event=${E1_ID}`)

    await expect(page.getByRole('heading', { name: 'Merch', exact: true })).toBeVisible({ timeout: 15000 })
    for (const stat of ['Products', 'Low stock', 'Orders to fulfil', 'Revenue']) {
      await expect(page.getByText(stat, { exact: true }).first()).toBeVisible()
    }
    for (const tab of ['Products', 'Inventory', 'Orders', 'Sales']) {
      await expect(page.getByRole('tab', { name: tab })).toBeVisible()
    }

    // Open Create product dialog and inspect unified marketplace controls without saving.
    await page.getByRole('button', { name: 'Add product' }).first().click()
    await expect(page.getByRole('heading', { name: 'Create product' })).toBeVisible({ timeout: 15000 })
    await expect(page.locator('#merch-name')).toBeVisible()
    await expect(page.locator('#merch-price')).toBeVisible()
    await expect(page.locator('#merch-event')).toBeVisible()
    await expect(page.locator('#merch-fulfillment')).toBeVisible()
    await expect(page.locator('#merch-deadline')).toBeVisible()
    await expect(page.locator('#merch-active')).toBeVisible()

    await page.getByRole('button', { name: 'Cancel' }).click()
    await expect(page.getByRole('heading', { name: 'Create product' })).toBeHidden()
  })

  test('orders tab renders status filters and seeded order row', async ({ page }) => {
    await login(page, ORGANIZER)
    await goto(page, `/organizer/merch?event=${E1_ID}&tab=orders`)

    const filterTabs = page.getByRole('tablist', { name: 'Filter orders by status' })
    await expect(filterTabs).toBeVisible({ timeout: 15000 })
    await expect(page.getByLabel('Search orders')).toBeVisible()
    await expect(page.getByRole('checkbox', { name: `Select ${SEED_ORDER}` })).toBeVisible({ timeout: 15000 })
  })
})

test.describe('Track 3 — Merch access control', () => {
  test('unauthenticated visitors to /runner/merch/orders and /organizer/merch redirect to login', async ({ page }) => {
    for (const path of ['/runner/merch/orders', '/organizer/merch']) {
      await goto(page, path)
      await page.waitForURL((url) => url.pathname === '/login', { timeout: 15000 })
      expect(new URL(page.url()).pathname).toBe('/login')
    }
  })
})
