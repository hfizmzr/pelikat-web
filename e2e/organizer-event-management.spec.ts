// Covers: FR-09–FR-14 (UC04 event builder, lifecycle/settings, race category management & read-only commission) — organizer event flows

import { test, expect } from '@playwright/test'
import { goto, keepDesktopView, login } from './helpers'

test.beforeEach(({ page }) => keepDesktopView(page))

const ORGANIZER = 'klcityrunners@pelikat.test'
// Seeded events owned by klcityrunners@pelikat.test (supabase/seed.sql)
const KL_NIGHT_RUN_ID = 'd0e5e000-0000-4000-8000-000000000021' // closed, physical
const VIRTUAL_60K_ID = 'd0e5e000-0000-4000-8000-000000000025' // published, virtual

test.describe('UC04 unauthenticated redirects', () => {
  for (const path of [
    '/organizer/events/new',
    `/organizer/events/${KL_NIGHT_RUN_ID}`,
    `/organizer/events/${KL_NIGHT_RUN_ID}/categories`,
  ]) {
    test(`redirects unauthenticated user from ${path} to /login`, async ({ page }) => {
      await goto(page, path)
      await page.waitForURL((url) => url.pathname === '/login', { timeout: 10000 })
      expect(page.url()).toContain('/login')
    })
  }
})

test.describe('UC04 organizer event creation form (non-mutating)', () => {
  test('renders physical event fields and validates required inputs', async ({ page }) => {
    await login(page, ORGANIZER)
    await goto(page, '/organizer/events/new')

    await expect(page.getByRole('heading', { name: 'Create event' })).toBeVisible({ timeout: 15000 })
    await expect(page.getByPlaceholder('e.g., KL Marathon 2027')).toBeVisible()
    await expect(page.getByPlaceholder('Describe your event...')).toBeVisible()
    await expect(page.locator('input[type="date"]')).toBeVisible()
    await expect(page.getByPlaceholder('e.g., Kuala Lumpur, Malaysia')).toBeVisible()
    await expect(page.locator('input[type="datetime-local"]')).toHaveCount(2)

    // Physical default includes REPC shirt inventory across all 6 sizes.
    await expect(page.getByRole('heading', { name: 'Race Entry Pack Collection (REPC) shirt inventory' })).toBeVisible()
    for (const size of ['XS', 'S', 'M', 'L', 'XL', 'XXL']) {
      await expect(page.getByText(size, { exact: true })).toBeVisible()
    }

    // Empty submit triggers client-side validation without creating an event.
    await page.getByRole('button', { name: 'Create event' }).click()
    await expect(page.getByText('Event name is required')).toBeVisible()
    await expect(page.getByText('Event date is required')).toBeVisible()
    expect(page.url()).toContain('/organizer/events/new')
  })

  test('switching event type to virtual swaps fields and validates target distance', async ({ page }) => {
    await login(page, ORGANIZER)
    await goto(page, '/organizer/events/new')
    await expect(page.getByRole('heading', { name: 'Create event' })).toBeVisible({ timeout: 15000 })

    // Event type is the first Radix Select (Status is the second).
    await page.getByRole('combobox').first().click()
    await page.getByRole('option', { name: 'Virtual run' }).click()

    await expect(page.getByPlaceholder('e.g., 21.1')).toBeVisible()
    await expect(page.getByPlaceholder('e.g., Kuala Lumpur, Malaysia')).toBeHidden()
    await expect(page.getByRole('heading', { name: 'Race Entry Pack Collection (REPC) shirt inventory' })).toBeHidden()
    await expect(
      page.getByText(/Virtual run: no venue, race-kit collection or physical bibs\./)
    ).toBeVisible()

    // Non-mutating validation: missing target distance blocks submission.
    await page.getByRole('button', { name: 'Create event' }).click()
    await expect(
      page.getByText('Target distance is required for virtual runs (km, min 0.1)')
    ).toBeVisible()
    expect(page.url()).toContain('/organizer/events/new')
  })
})

test.describe('UC04 organizer event detail lifecycle & tabs', () => {
  test('physical event shows KPIs, lifecycle settings sheet, and tabs (no Theme tab)', async ({ page }) => {
    await login(page, ORGANIZER)
    await goto(page, `/organizer/events/${KL_NIGHT_RUN_ID}`)

    await expect(page.getByRole('heading', { name: 'KL City Night Run 2026' })).toBeVisible({ timeout: 15000 })
    for (const label of ['Registrations', 'Checked in', 'Categories', 'Revenue']) {
      await expect(page.getByText(label, { exact: true }).first()).toBeVisible()
    }
    await expect(page.getByText(/Pelikat fee:/)).toBeVisible()

    // Physical events omit the Theme tab.
    for (const tab of ['Overview', 'Registrations', 'Categories']) {
      await expect(page.getByRole('tab', { name: tab })).toBeVisible()
    }
    await expect(page.getByRole('tab', { name: 'Theme' })).toHaveCount(0)

    // Switch through tabs.
    await page.getByRole('tab', { name: 'Registrations' }).click()
    await expect(page.getByText('All runner registrations for this event')).toBeVisible()

    await page.getByRole('tab', { name: 'Categories' }).click()
    await expect(page.getByText('Manage race categories for this event')).toBeVisible()
    await expect(page.getByRole('link', { name: 'Manage all' })).toBeVisible()

    // Inspect lifecycle controls inside Settings sheet without mutating.
    await page.getByRole('button', { name: 'Settings' }).click()
    await expect(page.getByRole('heading', { name: 'Event settings' })).toBeVisible()
    for (const status of ['Draft', 'Published', 'Closed']) {
      await expect(page.getByText(status, { exact: true }).first()).toBeVisible()
    }
    await expect(page.locator('#reg-open')).toBeVisible()
    await expect(page.locator('#reg-close')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Save Dates' })).toBeVisible()
    await expect(page.getByRole('switch', { name: 'Publish results' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Delete Event' })).toBeVisible()

    await page.keyboard.press('Escape')
  })

  test('virtual event exposes Theme tab and hides physical race-day quick actions', async ({ page }) => {
    await login(page, ORGANIZER)
    await goto(page, `/organizer/events/${VIRTUAL_60K_ID}`)

    await expect(page.getByRole('heading', { name: 'Virtual 60K Straits Challenge' })).toBeVisible({ timeout: 15000 })
    await expect(page.getByRole('tab', { name: 'Theme' })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Check-in dashboard' })).toHaveCount(0)
    await expect(page.getByRole('link', { name: 'REPC inventory' })).toHaveCount(0)
    await expect(page.getByRole('link', { name: 'Photo management' })).toHaveCount(0)
    await expect(page.getByRole('link', { name: 'Messages to runners' })).toBeVisible()
  })
})

test.describe('UC04 race category management surface', () => {
  test('displays category cards with read-only commission and add/edit dialogs', async ({ page }) => {
    await login(page, ORGANIZER)
    await goto(page, `/organizer/events/${KL_NIGHT_RUN_ID}/categories`)

    await expect(page.getByRole('heading', { name: 'Race categories' })).toBeVisible({ timeout: 15000 })
    await expect(page.getByText('Manage categories for KL City Night Run 2026')).toBeVisible()

    // Seeded categories show pricing, slots, BIB start, and read-only commission.
    await expect(page.getByText('Price', { exact: true }).first()).toBeVisible()
    await expect(page.getByText('Max slots', { exact: true }).first()).toBeVisible()
    await expect(page.getByText('BIB start', { exact: true }).first()).toBeVisible()
    await expect(page.getByText('Pelikat commission', { exact: true }).first()).toBeVisible()
    await expect(page.getByText('(read-only)').first()).toBeVisible()

    // Open Add category dialog and verify all form fields, then cancel safely.
    await page.getByRole('button', { name: 'Add category' }).click()
    const addDialog = page.getByRole('dialog')
    await expect(addDialog.getByRole('heading', { name: 'Add race category' })).toBeVisible()
    await expect(addDialog.locator('#cat-name')).toBeVisible()
    await expect(addDialog.locator('#cat-bib-prefix')).toBeVisible()
    await expect(addDialog.locator('#cat-min-age')).toBeVisible()
    await expect(addDialog.locator('#cat-max-age')).toBeVisible()
    await expect(addDialog.locator('#cat-price')).toBeVisible()
    await expect(addDialog.locator('#cat-max-slots')).toBeVisible()
    await expect(addDialog.locator('#cat-bib-start')).toBeVisible()
    await expect(addDialog.getByRole('combobox')).toBeVisible()
    await expect(addDialog.getByRole('button', { name: 'Add category' })).toBeVisible()

    await addDialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(addDialog).toBeHidden()

    // Open Edit dialog on first category card and cancel without saving.
    await page.getByRole('button', { name: 'Edit' }).first().click()
    const editDialog = page.getByRole('dialog')
    await expect(editDialog.getByRole('heading', { name: 'Edit category' })).toBeVisible()
    await expect(editDialog.getByRole('button', { name: 'Save Changes' })).toBeVisible()
    await editDialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(editDialog).toBeHidden()
  })
})
