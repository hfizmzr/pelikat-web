// Covers: FR-42–FR-49 (UC10 runner profile & PDPA, UC11 explore events & registration states), NFR06, NFR10

import { test, expect } from '@playwright/test'
import { goto, login } from './helpers'

const RUNNER_COMPLETE = 'runner1@pelikat.test'
// Complete profile, and never entered JB Ultra (runner1 has since registered for it).
const RUNNER_NOT_ENTERED = 'runner10@pelikat.test'
const RUNNER_INCOMPLETE = 'runner11@pelikat.test'
const RUNNER_UNREGISTERED_CLOSED = 'runner7@pelikat.test'

// Seeded events (supabase/seed.sql)
const KL_NIGHT_RUN_ID = 'd0e5e000-0000-4000-8000-000000000021' // closed, physical — runner1 registered (N10-001), runner7 unregistered
const VIRTUAL_60K_ID = 'd0e5e000-0000-4000-8000-000000000025' // published, virtual — runner1 registered
const JB_ULTRA_ID = 'd0e5e000-0000-4000-8000-000000000027' // published, physical, future open reg window — runner10 unregistered

test.describe('UC10–UC11 unauthenticated redirects', () => {
  for (const path of [
    '/runner',
    '/runner/profile',
    '/runner/events',
    `/runner/events/${JB_ULTRA_ID}`,
  ]) {
    test(`redirects unauthenticated user from ${path} to /login`, async ({ page }) => {
      await goto(page, path)
      await page.waitForURL((url) => url.pathname === '/login', { timeout: 10000 })
      expect(page.url()).toContain('/login')
    })
  }
})

test.describe('UC10 runner dashboard & profile (PDPA / PII / IC states)', () => {
  test('runner home renders the next race, what is left to do, stats and shortcuts', async ({ page }) => {
    await login(page, RUNNER_COMPLETE)
    await goto(page, '/runner')

    await expect(page.getByRole('heading', { name: 'Hi, Adam', exact: true })).toBeVisible({ timeout: 15000 })
    // Races move into the past as the seed data ages, so accept both states.
    await expect(
      page.getByRole('link', { name: 'Race details' }).or(page.getByRole('link', { name: 'Explore events' })).first(),
    ).toBeVisible()
    await expect(page.getByRole('navigation', { name: 'Shortcuts' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Your running' })).toBeVisible()
    for (const stat of ['Total distance', 'Current streak']) {
      await expect(page.getByText(stat, { exact: true })).toBeVisible()
    }
  })

  test('saved runner profile displays PII, encrypted IC state, PDPA consent, and safe account-deletion cancel flow', async ({ page }) => {
    await login(page, RUNNER_COMPLETE)
    await goto(page, '/runner/profile')

    await expect(page.getByRole('heading', { name: 'Profile', exact: true })).toBeVisible({ timeout: 15000 })
    await expect(page.locator('#full_name')).toHaveValue('Adam Faizal bin Harun')
    await expect(page.locator('#phone')).toBeVisible()
    const emailInput = page.locator('#email')
    await expect(emailInput).toBeDisabled()
    await expect(emailInput).toHaveValue(RUNNER_COMPLETE)

    await expect(page.locator('#dob')).toBeVisible()
    await expect(page.locator('#gender')).toBeVisible()
    await expect(page.locator('#t_shirt_size')).toBeVisible()
    await expect(page.locator('#emergency_contact_name')).toBeVisible()
    await expect(page.locator('#emergency_contact_phone')).toBeVisible()

    // PDPA consent section with standalone Privacy Policy link (FR-44).
    await expect(page.getByRole('heading', { name: 'PDPA consent' })).toBeVisible()
    await expect(page.locator('#pdpa')).toBeChecked()
    await expect(
      page.getByText('I consent to the collection and processing of my personal data in accordance with the')
    ).toBeVisible()
    const privacyLink = page.getByRole('link', { name: 'Privacy Policy' })
    await expect(privacyLink).toBeVisible()
    await expect(privacyLink).toHaveAttribute('href', '/privacy')

    // Identification document upload section + already-stored encrypted IC state.
    await expect(page.getByRole('heading', { name: 'Identification document' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Upload file' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Take photo' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Enter IC/passport manually' })).toBeVisible()
    await expect(page.getByText('IC/passport number securely stored')).toBeVisible()

    await expect(page.getByRole('heading', { name: 'Appearance' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Save profile' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Log out' })).toBeVisible()

    // Danger zone PDPA erasure confirmation: open, verify guard, and cancel safely.
    await expect(page.getByRole('heading', { name: 'Danger zone' })).toBeVisible()
    await page.getByRole('button', { name: 'Delete my account' }).click()
    await expect(page.locator('#delete-confirm')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Confirm delete' })).toBeDisabled()
    await page.getByRole('button', { name: 'Cancel' }).click()
    await expect(page.getByRole('button', { name: 'Delete my account' })).toBeVisible()
    await expect(page.locator('#delete-confirm')).toHaveCount(0)
  })

  test('public /privacy page loads with PDPA Privacy Policy content', async ({ page }) => {
    const res = await page.goto('/privacy')
    expect(res?.status()).toBe(200)
    await expect(page.getByRole('heading', { name: 'Privacy Policy' })).toBeVisible({ timeout: 10000 })
    await expect(page.getByText('Malaysia PDPA 2010 (Act 709)')).toBeVisible()
    await expect(page.getByText(/AES-256-GCM/)).toBeVisible()
  })

  test('incomplete runner profile shows gate banner and manual IC/passport input locked until saved', async ({ page }) => {
    await login(page, RUNNER_INCOMPLETE)
    await goto(page, '/runner/profile')

    await expect(page.getByRole('heading', { name: 'Profile', exact: true })).toBeVisible({ timeout: 15000 })
    await expect(page.getByRole('status')).toContainText('Finish your profile to unlock Pelikat.')
    await expect(page.locator('#ic_number')).toBeVisible()
    await expect(page.getByText('Save your profile before uploading your document.').first()).toBeVisible()
    await expect(page.getByRole('button', { name: 'Save encrypted' })).toBeDisabled()
  })
})

test.describe('UC11 explore events listing and registration page states', () => {
  test('explore events supports period tabs, registered section, and search filtering', async ({ page }) => {
    await login(page, RUNNER_NOT_ENTERED)
    await goto(page, '/runner/events')

    await expect(page.getByRole('heading', { name: 'Explore events' })).toBeVisible({ timeout: 15000 })
    await expect(page.getByLabel('Search events and locations')).toBeVisible()

    const periodNav = page.getByLabel('When')
    for (const label of ['Upcoming', 'Past', 'All']) {
      await expect(periodNav.getByRole('link', { name: label })).toBeVisible()
    }
    await expect(periodNav.getByRole('link', { name: 'Upcoming' })).toHaveAttribute('aria-current', 'page')
    await expect(page.getByRole('heading', { name: 'Discover events' })).toBeVisible()

    await periodNav.getByRole('link', { name: 'Past' }).click()
    await page.waitForURL((url) => url.searchParams.get('period') === 'past', { timeout: 15000 })
    await expect(periodNav.getByRole('link', { name: 'Past' })).toHaveAttribute('aria-current', 'page')

    await goto(page, '/runner/events?period=upcoming&search=JB%20Ultra')
    await expect(page.getByRole('heading', { name: 'Search results' })).toBeVisible({ timeout: 15000 })
    await expect(page.getByText('JB Ultra Marathon 2027').first()).toBeVisible()
  })

  test('search also finds a race the runner already joined', async ({ page }) => {
    await login(page, RUNNER_COMPLETE)
    await goto(page, '/runner/events?period=all&search=JB%20Ultra')
    const results = page.getByRole('region', { name: 'Search results' })
    await expect(results.getByRole('link', { name: /JB Ultra Marathon 2027/ })).toBeVisible({ timeout: 15000 })
  })

  test('search accepts a place with a comma, as the list shows it', async ({ page }) => {
    await login(page, RUNNER_COMPLETE)
    await goto(page, '/runner/events?period=all&search=Dataran%20Merdeka%2C%20Kuala%20Lumpur')
    const results = page.getByRole('region', { name: 'Search results' })
    await expect(results.getByRole('link', { name: /KL City Night Run 2026/ })).toBeVisible({ timeout: 15000 })
  })

  test('an address with two searches uses the first', async ({ page }) => {
    await login(page, RUNNER_COMPLETE)
    await goto(page, '/runner/events?period=all&search=JB%20Ultra&search=zzz')
    await expect(page.getByLabel('Search events and locations')).toHaveValue('JB Ultra', { timeout: 15000 })
    await expect(page.getByRole('link', { name: /JB Ultra Marathon 2027/ })).toBeVisible()
  })

  test('already-registered physical event displays BIB, category, and post-registration links', async ({ page }) => {
    await login(page, RUNNER_COMPLETE)
    await goto(page, `/runner/events/${KL_NIGHT_RUN_ID}`)

    await expect(page.getByRole('heading', { name: 'My registration' })).toBeVisible({ timeout: 15000 })
    await expect(page.getByText("You're registered").first()).toBeVisible()
    await expect(page.getByText('N10-001')).toBeVisible()
    await expect(page.getByText('Payment status')).toBeVisible()
    await expect(page.getByRole('link', { name: 'Event photos' })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Event leaderboard' })).toBeVisible()
  })

  test('already-registered virtual event displays progress and virtual tag', async ({ page }) => {
    await login(page, RUNNER_COMPLETE)
    await goto(page, `/runner/events/${VIRTUAL_60K_ID}`)

    await expect(page.getByText('Virtual run')).toBeVisible({ timeout: 15000 })
    await expect(page.getByText("You're registered").first()).toBeVisible()
    await expect(page.getByText('Progress', { exact: true })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Event leaderboard' })).toBeVisible()
  })

  test('unregistered open event shows category selection, saved profile prefill, and Register now CTA', async ({ page }) => {
    await login(page, RUNNER_NOT_ENTERED)
    await goto(page, `/runner/events/${JB_ULTRA_ID}`)

    await expect(page.getByRole('heading', { name: 'My registration' })).toBeVisible({ timeout: 15000 })
    await expect(page.getByText('Using your saved profile')).toBeVisible()
    await expect(page.getByText('Securely on file (encrypted)')).toBeVisible()
    await expect(page.getByRole('button', { name: /RM \d+/ }).first()).toBeVisible()
    await expect(page.getByRole('button', { name: 'Register now' })).toBeVisible()
  })

  test('unregistered closed event displays closed-registration notice with no CTA', async ({ page }) => {
    await login(page, RUNNER_UNREGISTERED_CLOSED)
    await goto(page, `/runner/events/${KL_NIGHT_RUN_ID}`)

    await expect(page.getByRole('heading', { name: 'My registration' })).toBeVisible({ timeout: 15000 })
    await expect(page.getByText('Registration is closed for this event.').first()).toBeVisible()
    await expect(page.getByRole('button', { name: 'Register now' })).toHaveCount(0)
  })
})
