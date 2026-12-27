// Covers: FR-56 / UC13 (Find My Photos hub + nav), UC10 / FR-43 (emergency contact validation),
// physical leaderboard subtitle, and UC12 Alt Flow #4 (offline proxy consent button)

import { test, expect } from '@playwright/test'
import { goto, login } from './helpers'

const RUNNER = 'runner1@pelikat.test'
const KL_NIGHT_RUN_ID = 'd0e5e000-0000-4000-8000-000000000021'

test.describe('Runner Photos Hub & spec polish', () => {
  test('bottom nav shows Photos (not Badges) and Runner Home Shortcuts opens /runner/badges', async ({ page }) => {
    await login(page, RUNNER)
    await goto(page, '/runner')

    const nav = page.locator('nav').filter({ has: page.getByRole('link', { name: 'Photos' }) }).first()
    await expect(nav.getByRole('link', { name: 'Photos' })).toHaveAttribute('href', '/runner/photos')
    await expect(nav.getByRole('link', { name: 'Badges' })).toHaveCount(0)

    const shortcuts = page.getByRole('navigation', { name: 'Shortcuts' })
    const badgesShortcut = shortcuts.getByRole('link', { name: 'Badges' })
    await expect(badgesShortcut).toHaveAttribute('href', '/runner/badges')
    await badgesShortcut.click()
    await page.waitForURL('**/runner/badges', { timeout: 15000 })
    await expect(page.getByRole('heading', { name: 'Badges', exact: true })).toBeVisible({ timeout: 15000 })
  })

  test('/runner/photos renders event filter and filters cleanly with no console/page errors', async ({ page }) => {
    const errors: string[] = []
    page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`))
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`)
    })

    await login(page, RUNNER)
    await goto(page, '/runner/photos')

    await expect(page.getByRole('heading', { name: 'Find My Photos' })).toBeVisible({ timeout: 15000 })
    const trigger = page.getByRole('combobox', { name: 'Filter photos by event' })
    await expect(trigger).toBeVisible()
    await expect(trigger).toHaveText(/All events/)

    await trigger.click()
    const options = page.getByRole('option')
    const optionCount = await options.count()
    expect(optionCount).toBeGreaterThanOrEqual(2)
    await options.nth(1).click()
    await page.waitForURL(/\/runner\/photos\?event=/, { timeout: 15000 })
    await expect(page.getByRole('heading', { name: 'Find My Photos' })).toBeVisible()
    expect(errors).toEqual([])
  })

  test('/runner/profile shows inline validation errors when emergency contact is cleared and Save is clicked', async ({ page }) => {
    await login(page, RUNNER)
    await goto(page, '/runner/profile')

    const nameInput = page.getByLabel('Contact name')
    const phoneInput = page.getByLabel('Contact phone')
    await expect(nameInput).toBeVisible({ timeout: 15000 })
    await expect(phoneInput).toBeVisible()
    // Wait for fetchProfile() to populate controlled inputs before clearing them.
    await expect(nameInput).not.toHaveValue('', { timeout: 15000 })
    await expect(phoneInput).not.toHaveValue('', { timeout: 15000 })

    await nameInput.fill('')
    await phoneInput.fill('')
    await page.getByRole('button', { name: 'Save profile' }).click()

    await expect(page.getByText(/Enter an emergency contact name/i)).toBeVisible({ timeout: 10000 })
    await expect(page.getByText(/Enter a valid emergency contact phone number/i)).toBeVisible()
  })

  test('/runner/leaderboard physical event subtitle is "Race rankings by finish time"', async ({ page }) => {
    await login(page, RUNNER)
    await goto(page, `/runner/leaderboard?event_id=${KL_NIGHT_RUN_ID}`)

    await expect(page.getByText('Race rankings by finish time')).toBeVisible({ timeout: 15000 })
  })

  test('/runner/events/[id]/bib disables proxy consent button when offline', async ({ page, context }) => {
    await login(page, RUNNER)
    await goto(page, `/runner/events/${KL_NIGHT_RUN_ID}/bib`)

    const onlineLink = page.getByRole('link', { name: 'Generate proxy collection code' })
    await expect(onlineLink).toBeVisible({ timeout: 15000 })

    await context.setOffline(true)
    await page.evaluate(() => window.dispatchEvent(new Event('offline')))

    const offlineButton = page.getByRole('button', { name: 'Generate proxy collection code' })
    await expect(offlineButton).toBeDisabled()
    await expect(page.getByText('Requires an internet connection')).toBeVisible()

    await context.setOffline(false)
    await page.evaluate(() => window.dispatchEvent(new Event('online')))
    await expect(page.getByRole('link', { name: 'Generate proxy collection code' })).toBeVisible()
  })
})
