// Covers: FR-61, FR-62, FR-64, FR-65 (UC14 badges, e-certificates, run-log history & share card); FR-29–FR-32 (UC17 notifications, Web Push settings & broadcast composer); NFR12

import { test, expect } from '@playwright/test'
import { goto, keepDesktopView, login } from './helpers'

test.beforeEach(({ page }) => keepDesktopView(page))

const RUNNER = 'runner1@pelikat.test'
const ORGANIZER = 'klcityrunners@pelikat.test'
const KL_NIGHT_RUN_ID = 'd0e5e000-0000-4000-8000-000000000021'

test.describe('UC14 & UC17 unauthenticated redirects', () => {
  for (const path of [
    '/runner/badges',
    '/runner/run-log',
    '/runner/notifications',
    `/organizer/events/${KL_NIGHT_RUN_ID}/messages`,
  ]) {
    test(`redirects unauthenticated user from ${path} to /login`, async ({ page }) => {
      await goto(page, path)
      await page.waitForURL((url) => url.pathname === '/login', { timeout: 10000 })
      expect(page.url()).toContain('/login')
    })
  }
})

test.describe('UC14 runner badges & e-certificates', () => {
  test('displays earned badges with certificate download and share affordances', async ({ page }) => {
    await login(page, RUNNER)
    await goto(page, '/runner/badges')

    await expect(page.getByRole('heading', { name: 'Badges', exact: true })).toBeVisible({ timeout: 15000 })
    await expect(page.getByText(/\d+ badges? earned · each comes with a certificate/)).toBeVisible()

    // Seeded finisher_e_cert rows (not in BADGE_DEFINITIONS) fall back to
    // badge_key.replace('_', ' ') → "finisher e_cert".
    await expect(page.getByText('finisher e_cert').first()).toBeVisible()
    await expect(page.getByText('KL City Night Run 2026')).toBeVisible()

    await expect(page.getByRole('button', { name: 'Download certificate' }).first()).toBeVisible()
    await expect(page.getByRole('button', { name: 'Share' }).first()).toBeVisible()
  })
})

test.describe('UC14 runner run-log history & share card controls', () => {
  test('renders summary stats, log controls, and seeded history (non-mutating)', async ({ page }) => {
    await login(page, RUNNER)
    await goto(page, '/runner/run-log')

    await expect(page.getByRole('heading', { name: 'Run log' })).toBeVisible({ timeout: 15000 })
    for (const label of ['Distance', 'Time', 'Runs']) {
      await expect(page.getByText(label, { exact: true }).first()).toBeVisible()
    }
    await expect(page.getByRole('link', { name: 'Start GPS tracking' })).toBeVisible()
    await expect(page.locator('input[placeholder="5.0"]')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Log run' })).toBeVisible()

    await expect(page.getByRole('heading', { name: 'Run history' })).toBeVisible()
    await expect(page.getByText(/\d+(\.\d+)? km/).first()).toBeVisible()

    // RunShareCard ("View share card") only renders on entries with gps_data.length >= 2;
    // seeded run_logs are manual entries without GPS tracks. If one is present, verify its dialog opens and closes cleanly.
    const shareCardBtn = page.getByRole('button', { name: 'View share card' }).first()
    if ((await shareCardBtn.count()) > 0) {
      await shareCardBtn.click()
      const dialog = page.getByRole('dialog')
      await expect(dialog.getByRole('heading', { name: 'Run share card' })).toBeVisible()
      await expect(dialog.getByRole('button', { name: 'Download' })).toBeVisible()
      await expect(dialog.getByRole('button', { name: 'Share' })).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(dialog).toBeHidden()
    }
  })
})

test.describe('UC17 runner notifications & Web Push settings', () => {
  test('renders Web Push settings card and in-app notification history or empty state', async ({ page }) => {
    await login(page, RUNNER)
    await goto(page, '/runner/notifications')

    await expect(page.getByRole('heading', { name: 'Notifications', exact: true })).toBeVisible({ timeout: 15000 })
    await expect(page.getByRole('link', { name: 'Back' })).toBeVisible()

    // PushSettingsCard resolves device/browser support asynchronously.
    await expect(page.getByRole('heading', { name: 'Push notifications' })).toBeVisible()
    await expect(page.getByText('Checking this device…')).toBeHidden({ timeout: 10000 })

    // NotificationList renders either the unread/caught-up header or the empty state.
    const hasHistory = page.getByText(/(\d+ unread|All caught up)/)
    const emptyState = page.getByText('No notifications yet')
    await expect(hasHistory.or(emptyState)).toBeVisible()
  })
})

test.describe('UC17 organizer broadcast composer (FR-32, non-mutating)', () => {
  test('renders composer, channel switches, live preview, and blocks empty/partial submit', async ({ page }) => {
    await login(page, ORGANIZER)
    await goto(page, `/organizer/events/${KL_NIGHT_RUN_ID}/messages`)

    await expect(page.getByRole('heading', { name: 'Messages', exact: true })).toBeVisible({ timeout: 15000 })
    await expect(
      page.getByText('Broadcast updates to runners registered for KL City Night Run 2026')
    ).toBeVisible()

    const subjectInput = page.locator('#broadcast-subject')
    const bodyInput = page.locator('#broadcast-body')
    const emailSwitch = page.getByRole('switch', { name: 'Send email' })
    const pushSwitch = page.getByRole('switch', { name: 'Send push notification' })
    const sendButton = page.getByRole('button', { name: /^Send to \d+ runners?$/ })

    await expect(subjectInput).toBeVisible()
    await expect(bodyInput).toBeVisible()
    await expect(page.getByText('0/120')).toBeVisible()
    await expect(page.getByText('0/2000')).toBeVisible()
    await expect(emailSwitch).toBeChecked()
    await expect(pushSwitch).toBeChecked()

    // Empty submit is blocked (button disabled).
    await expect(sendButton).toBeDisabled()

    // Subject alone is still insufficient.
    await subjectInput.fill('Race-kit reminder')
    await expect(page.getByText('17/120')).toBeVisible()
    await expect(sendButton).toBeDisabled()

    // Preview updates live across Email and Push tabs; never confirm-send.
    await expect(page.getByRole('tab', { name: 'Email' })).toBeVisible()
    await page.getByRole('tab', { name: 'Push' }).click()
    await expect(page.getByText('Race-kit reminder')).toBeVisible()

    await expect(page.getByText('Sent messages', { exact: true })).toBeVisible()
  })
})
