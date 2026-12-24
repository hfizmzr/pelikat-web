// Covers: the sample dashboard on the landing page shows every row at each width

import { test, expect } from '@playwright/test'

for (const width of [320, 390, 820, 1024, 1360]) {
  test(`landing dashboard rows all fit at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.goto('/')

    for (const name of ['Overview', 'Runners', 'Kit collection', 'Merch', 'Finance']) {
      const tab = page.getByRole('tab', { name })
      await expect(async () => {
        await tab.click()
        await expect(tab).toHaveAttribute('aria-selected', 'true', { timeout: 500 })
      }).toPass()

      const cut = await page.getByRole('tabpanel').evaluate((panel) => {
        const rows = [...panel.querySelectorAll<HTMLElement>('tr, li')].filter((row) => row.offsetParent)
        return rows
          .filter((row) => {
            for (let box = row.parentElement; box && box !== panel.parentElement; box = box.parentElement) {
              const clips = getComputedStyle(box).overflowY !== 'visible'
              if (clips && row.getBoundingClientRect().bottom > box.getBoundingClientRect().bottom + 1) return true
            }
            return false
          })
          .map((row) => row.textContent)
      })
      expect(cut, `${name} rows cut off`).toEqual([])
    }
  })
}
