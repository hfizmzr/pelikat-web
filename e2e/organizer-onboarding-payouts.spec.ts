// Covers: UC01, UC02, UC09 / FR-01, FR-02, FR-04, FR-05, FR-74, FR-75 — onboarding, commissions, and payouts

import { test, expect } from '@playwright/test'
import { goto, keepDesktopView, login } from './helpers'

const ADMIN = 'admin1@pelikat.test'
const ORGANIZER = 'klcityrunners@pelikat.test'

test.describe('Track 1 — Organizer onboarding (UC01 / FR-01, FR-05)', () => {
  test('landing page advertises RM 0 upfront commission model with no subscription', async ({ page }) => {
    await goto(page, '/organizer/apply')

    await expect(page.getByRole('heading', { name: 'Run your races on Pelikat' })).toBeVisible({ timeout: 15000 })
    await expect(page.getByText('RM 0 upfront')).toBeVisible()
    await expect(page.getByText('Commission deducted per transaction')).toBeVisible()
    await expect(page.getByText('Every feature included — no annual fee')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Apply as organizer' })).toBeVisible()
  })

  test('a phone visitor stays on the apply page', async ({ browser, baseURL }) => {
    const context = await browser.newContext({
      baseURL,
      viewport: { width: 393, height: 851 },
      hasTouch: true,
      userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36',
    })
    const page = await context.newPage()
    await goto(page, '/')
    await page.locator('a[data-hero-cta]').first().click()
    await page.waitForURL((url) => url.pathname === '/organizer/apply', { timeout: 15000 })
    // The redirect to the phone console fires late, once the page is live.
    await page.waitForTimeout(2500)
    expect(new URL(page.url()).pathname).toBe('/organizer/apply')
    await expect(page.getByRole('button', { name: 'Apply as organizer' })).toBeVisible()
    await context.close()
  })

  test('application form requires bank details and T&C acceptance before submit', async ({ page }) => {
    await goto(page, '/organizer/apply')
    await page.getByRole('button', { name: 'Apply as organizer' }).click()

    await expect(page.getByRole('heading', { name: 'Apply to become an organizer' })).toBeVisible({ timeout: 15000 })
    await expect(page.locator('#name')).toBeVisible()
    await expect(page.locator('#email')).toBeVisible()
    await expect(page.locator('#event-name')).toBeVisible()
    await expect(page.locator('#event-description')).toBeVisible()

    // Encrypted payout bank details section (FR-01 / NFR06).
    await expect(page.getByRole('heading', { name: 'Payout bank details' })).toBeVisible()
    await expect(page.locator('#bank-name')).toBeVisible()
    await expect(page.locator('#bank-account-holder')).toBeVisible()
    await expect(page.locator('#bank-account-number')).toBeVisible()

    // Submit stays disabled until Organizer Terms & Conditions are accepted.
    const submitBtn = page.getByRole('button', { name: 'Submit application' })
    const termsCheckbox = page.locator('#organizer-terms')
    await expect(termsCheckbox).not.toBeChecked()
    await expect(submitBtn).toBeDisabled()

    // Open the T&C dialog and accept — enables submit (do NOT submit form).
    await page.getByRole('button', { name: 'Organizer Terms & Conditions' }).click()
    await expect(page.getByRole('heading', { name: 'Organizer Terms & Conditions' })).toBeVisible()
    await page.getByRole('button', { name: 'Accept Terms' }).click()
    await expect(termsCheckbox).toBeChecked()
    await expect(submitBtn).toBeEnabled()
  })

  test('unauthenticated visitor to /organizer/account-inactive is redirected away', async ({ page }) => {
    await goto(page, '/organizer/account-inactive')
    await page.waitForURL((url) => url.pathname !== '/organizer/account-inactive', { timeout: 15000 })
    expect(new URL(page.url()).pathname).not.toBe('/organizer/account-inactive')
  })
})

test.describe('Track 2 — Admin commission engine & payouts (UC02 / FR-02, FR-04, FR-74)', () => {
  test('admin billing page renders revenue ledger, settlements tab, and Blast Payout workflow', async ({ page }) => {
    await login(page, ADMIN)
    await goto(page, '/admin/billing')

    await expect(page.getByRole('heading', { name: 'Billing & Payouts' })).toBeVisible({ timeout: 15000 })
    for (const label of [
      'Gross volume',
      'Pelikat commission earned',
      'Pending payouts payable',
      'Disbursed payouts',
    ]) {
      await expect(page.getByText(label, { exact: true }).first()).toBeVisible()
    }

    await expect(page.getByRole('tab', { name: 'Revenue & commission ledger' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Transaction ledger' })).toBeVisible()

    // Switch to Settlements & Blast Payout tab.
    await page.getByRole('tab', { name: /Settlements & Blast Payout/ }).click()
    await expect(page.getByRole('heading', { name: 'Settlement batches' })).toBeVisible({ timeout: 15000 })
    await expect(page.getByLabel('Filter payout status')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Generate ready batches' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Export bank CSV' })).toBeVisible()

    // If a ready batch is seeded/present, verify the Blast Payout modal without disbursing.
    const blastBtn = page.getByRole('button', { name: 'Blast Payout' }).first()
    if ((await blastBtn.count()) > 0 && (await blastBtn.isVisible())) {
      await blastBtn.click()
      await expect(page.getByRole('heading', { name: 'Blast Payout' })).toBeVisible()
      await expect(page.locator('#blast-transfer-ref')).toBeVisible()
      await expect(page.getByRole('button', { name: 'Confirm Blast Payout' })).toBeVisible()
      await page.getByRole('button', { name: 'Cancel' }).click()
      await expect(page.locator('#blast-transfer-ref')).toBeHidden()
    }
  })
})

test.describe('Track 2 — Organizer financial breakdown & payouts (UC09 / FR-75)', () => {
  test.beforeEach(({ page }) => keepDesktopView(page))

  test('organizer finance page displays KPI cards, revenue streams, and payout batches', async ({ page }) => {
    await login(page, ORGANIZER)
    await goto(page, '/organizer/financial')

    await expect(page.getByRole('heading', { name: 'Finance', exact: true })).toBeVisible({ timeout: 15000 })
    await expect(page.getByRole('button', { name: 'Export report' })).toBeVisible()

    for (const kpi of ['Gross', 'Pelikat Commission (RM)', 'Net Organizer Payout', 'Disbursed Payouts']) {
      await expect(page.getByText(kpi, { exact: true }).first()).toBeVisible()
    }

    await expect(page.getByText(/^\d+\.\d{2}% weighted average/)).toBeVisible()

    await expect(page.getByRole('heading', { name: 'Revenue by stream' })).toBeVisible()
    for (const stream of ['Registrations', 'Merchandise', 'Photo sales']) {
      await expect(page.getByRole('table').first().getByText(stream, { exact: true })).toBeVisible()
    }

    await expect(page.getByRole('heading', { name: 'Payout batches' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Monthly gross revenue' })).toBeVisible()
  })

  test('unauthenticated visitor to /organizer/financial is redirected to login', async ({ page }) => {
    await goto(page, '/organizer/financial')
    await page.waitForURL((url) => url.pathname === '/login', { timeout: 15000 })
    expect(new URL(page.url()).pathname).toBe('/login')
  })
})
