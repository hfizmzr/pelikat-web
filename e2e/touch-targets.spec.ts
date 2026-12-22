// Covers: 44px touch-target accessibility (PWA usability supplement — no FR/NFR row)

import { test, expect } from '@playwright/test'

test.describe('Usability: Touch Targets', () => {
  test('primary CTA buttons are at least 44px tall on landing', async ({ page }) => {
    await page.goto('/')
    await page.waitForLoadState('networkidle')
    await page.setViewportSize({ width: 375, height: 667 })

    const primaryCta = page.locator('a[data-hero-cta]').first()
    await expect(primaryCta).toBeVisible()
    await expect(primaryCta).toContainText('Apply as organizer')

    const box = await primaryCta.boundingBox()
    expect(box, 'Apply as organizer CTA bounding box should exist').not.toBeNull()
    expect(box!.height, `Apply as organizer CTA too short: ${box!.height}px`).toBeGreaterThanOrEqual(44)
  })

  test('mobile menu button is at least 44x44px', async ({ page }) => {
    await page.goto('/')
    await page.waitForLoadState('networkidle')
    await page.setViewportSize({ width: 375, height: 667 })

    const menuButton = page.locator('button[aria-label="Open menu"]')
    await expect(menuButton).toBeVisible()

    const box = await menuButton.boundingBox()
    if (box) {
      expect(box.width).toBeGreaterThanOrEqual(44)
      expect(box.height).toBeGreaterThanOrEqual(44)
    }
  })

  test('login form inputs have adequate touch targets', async ({ page }) => {
    await page.goto('/login')
    await page.waitForLoadState('networkidle')
    await page.setViewportSize({ width: 375, height: 667 })

    const inputs = page.locator('input:visible')
    const count = await inputs.count()
    if (count === 0) {
      test.skip(true, 'No visible input elements on login page')
      return
    }

    for (let i = 0; i < count; i++) {
      const box = await inputs.nth(i).boundingBox()
      if (box) {
        expect(box.height, `Input ${i} on login page is too short: ${box.height}px`).toBeGreaterThanOrEqual(44)
      }
    }
  })

  test('registration form inputs have adequate touch targets', async ({ page }) => {
    await page.goto('/register')
    await page.waitForLoadState('networkidle')
    await page.setViewportSize({ width: 375, height: 667 })

    const inputs = page.locator('input:visible')
    const count = await inputs.count()
    if (count === 0) {
      test.skip(true, 'No visible input elements on register page')
      return
    }

    for (let i = 0; i < count; i++) {
      const box = await inputs.nth(i).boundingBox()
      if (box) {
        expect(box.height, `Input ${i} on register page is too short: ${box.height}px`).toBeGreaterThanOrEqual(44)
      }
    }
  })

  test('main CTA buttons are at least 44px tall', async ({ page }) => {
    await page.goto('/')
    await page.waitForLoadState('networkidle')
    await page.setViewportSize({ width: 375, height: 667 })

    const heroCtas = [
      { locator: page.locator('a[data-hero-cta]').first(), label: 'Apply as organizer' },
      { locator: page.locator('a[href="/register"]').first(), label: "I'm a runner" },
    ]

    for (const cta of heroCtas) {
      await expect(cta.locator).toBeVisible()
      await expect(cta.locator).toContainText(cta.label)
      const box = await cta.locator.boundingBox()
      expect(box, `${cta.label} CTA bounding box should exist`).not.toBeNull()
      expect(box!.height, `${cta.label} CTA too short: ${box!.height}px`).toBeGreaterThanOrEqual(44)
    }
  })
})
