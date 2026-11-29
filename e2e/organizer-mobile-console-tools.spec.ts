// Covers: FR-69 (UC15) — organizer mobile console tool links must reach their
// target tool pages. Regression for the 2026-11-21 mobile bounce bug: in an
// installed PWA (display-mode standalone) every tool button was yanked back
// to the mobile shell home by the organizer layout's standalone redirect,
// because the four tool pages are desktop routes under /organizer/events/*.
// Also pins the role-guard contract: signed-out users go to /login, never '/'.

import { test, expect } from '@playwright/test'
import { goto, login } from './helpers'

test.use({ viewport: { width: 393, height: 851 } })

const EVENT_TOOLS = [
  { label: 'Check-in', segment: 'checkin' },
  { label: 'Registrations', segment: 'registrations' },
  { label: 'Leaderboard', segment: 'leaderboard' },
  { label: 'Race categories', segment: 'categories' },
] as const

function toolLink(page: import('@playwright/test').Page, label: string) {
  return page.locator('nav[aria-label="Event tools"]').getByRole('link', { name: label })
}

/**
 * Emulate an installed PWA: display-mode standalone (+ iOS navigator.standalone).
 * Must be installed before the first navigation so the layout's
 * matchMedia('(display-mode: standalone)') probe sees it.
 */
async function emulateStandalone(page: import('@playwright/test').Page) {
  await page.addInitScript(() => {
    const origMatch = window.matchMedia.bind(window)
    window.matchMedia = (query) =>
      query === '(display-mode: standalone)'
        ? {
            matches: true,
            media: query,
            onchange: null,
            addListener() {},
            removeListener() {},
            addEventListener() {},
            removeEventListener() {},
            dispatchEvent: () => false,
          }
        : origMatch(query)
    Object.defineProperty(navigator, 'standalone', { get: () => true })
  })
}

test.describe('organizer mobile console → event tool links (plain mobile browser)', () => {
  for (const tool of EVENT_TOOLS) {
    test(`${tool.label} tool button lands on its tool page, not '/'`, async ({ page }) => {
      await login(page, 'klcityrunners@pelikat.test')
      await goto(page, '/organizer/mobile/console')

      // Follow the link's own href (server-rendered from the active event)
      // so the assertion survives seed-event changes.
      const href = await toolLink(page, tool.label).getAttribute('href')
      expect(href).toContain(`/organizer/events/`)
      expect(href).toContain(`/${tool.segment}`)

      await toolLink(page, tool.label).click()
      await page.waitForURL((url) => url.pathname === href, { timeout: 15000 })
      // The standalone redirect fires late (once the tool page hydrates),
      // so assert the URL AFTER it has had the chance to bounce. Without
      // the settle the assertion would pass vacuously mid-bounce.
      await page.waitForTimeout(2500)
      expect(new URL(page.url()).pathname).toBe(href)
      expect(new URL(page.url()).pathname).not.toBe('/')
    })
  }
})

test.describe('organizer mobile console → event tool links (installed PWA, standalone)', () => {
  test.beforeEach(async ({ page }) => {
    await emulateStandalone(page)
    await login(page, 'klcityrunners@pelikat.test')
  })

  for (const tool of EVENT_TOOLS) {
    test(`${tool.label} tool button survives the standalone redirect`, async ({ page }) => {
      await goto(page, '/organizer/mobile/console')
      const href = await toolLink(page, tool.label).getAttribute('href')
      expect(href).toContain(`/${tool.segment}`)

      await toolLink(page, tool.label).click()
      // REGRESSION: the standalone redirect used to replace() these
      // navigations back to /organizer/mobile — and it fires LATE, once
      // the tool page hydrates, so assert on the settled URL, not the
      // first one the router reports.
      await page.waitForURL((url) => url.pathname === href, { timeout: 15000 })
      await page.waitForTimeout(2500)
      expect(new URL(page.url()).pathname).toBe(href)
      expect(new URL(page.url()).pathname).not.toBe('/')
      expect(new URL(page.url()).pathname).not.toBe('/organizer/mobile')
    })
  }

  test('standalone redirect still fires for non-tool desktop routes', async ({ page }) => {
    await goto(page, '/organizer')
    await page.waitForURL((url) => url.pathname === '/organizer/mobile', { timeout: 15000 })
  })
})

test.describe('organizer mobile console tool links (signed-out)', () => {
  test('signed-out user opening a tool page goes to /login, never /', async ({ page }) => {
    // Any event id works: the guard must redirect on role before the
    // page can render, and must never send the user to '/'.
    await goto(page, '/organizer/events/00000000-0000-0000-0000-000000000000/checkin')
    await page.waitForURL((url) => url.pathname === '/login', { timeout: 15000 })
  })
})
