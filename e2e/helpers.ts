// Covers: shared Playwright helpers (seeded-event sign-in/shortcuts) — support file, no direct FR coverage

import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { test, type Page } from '@playwright/test'

/**
 * Email/password login through the standard /login form (seeded dev accounts
 * — all passwords come from supabase/seed.sql: `Pelikat-Dev-2026!`).
 * Resolves once the middleware has landed us off /login.
 */
async function loginWithForm(page: Page, email: string) {
  const password = 'Pelikat-Dev-2026!'
  await page.goto('/login')
  // Dev-mode hydration settle: before React is live the submit is a native
  // (dead) form POST — WebKit is fast enough to hit that window consistently.
  await page.waitForLoadState('networkidle')
  await page.fill('#login-email', email)
  await page.fill('#login-password', password)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await page.waitForURL((url) => url.pathname !== '/login', { timeout: 15000 })
  // Let the post-login router.push land before the caller navigates on.
  await page.waitForLoadState('networkidle')
}

/** A sign-in lasts one hour; half of that leaves time for the test itself. */
const SAVED_LOGIN_MAX_AGE_MS = 30 * 60 * 1000

/**
 * Signs the page in as a seeded account. The form is used once per account,
 * then its cookies are reused for up to 30 minutes: a sign-in for every test
 * hits Supabase's limit ("Request rate limit reached"). The age check matters
 * in UI mode and in long runs, where the saved cookies could have expired.
 */
export async function login(page: Page, email: string) {
  const dir = path.join(test.info().project.outputDir, '.auth')
  const file = path.join(dir, `${email}.json`)
  await page.context().clearCookies()

  let saved: string | null = null
  try {
    const age = Date.now() - statSync(file).mtimeMs
    if (age < SAVED_LOGIN_MAX_AGE_MS) saved = readFileSync(file, 'utf8')
  } catch {
    // First use of this account in this run.
  }
  if (saved) {
    await page.context().addCookies(JSON.parse(saved))
    return
  }

  await loginWithForm(page, email)
  mkdirSync(dir, { recursive: true })
  // Rename, so another worker never reads a half-written file.
  const draft = `${file}.${test.info().workerIndex}`
  writeFileSync(draft, JSON.stringify(await page.context().cookies()))
  renameSync(draft, file)
}

/**
 * Phones are sent from the organizer's desktop pages to /organizer/mobile.
 * This is the choice "View desktop" saves, so those pages stay open on the
 * phone projects too. Call it before the first page load.
 */
export async function keepDesktopView(page: Page) {
  await page.addInitScript(() => window.localStorage.setItem('organizer_desktop_view', '1'))
}

/**
 * goto() with a retry for the WebKit "interrupted by another navigation"
 * race: the post-login SPA router.push can still be settling when the
 * caller's navigation fires — replaying the goto is always correct there.
 */
export async function goto(page: Page, path: string) {
  for (let attempt = 0; ; attempt++) {
    try {
      await page.goto(path, { timeout: 20000 })
      return
    } catch (error) {
      const interrupted = String(error).includes('interrupted by another navigation')
      if (!interrupted || attempt >= 5) throw error
      // The contending SPA push is in flight: let it finish, take a breath.
      await page.waitForLoadState('networkidle').catch(() => {})
      await page.waitForTimeout(1500)
    }
  }
}
