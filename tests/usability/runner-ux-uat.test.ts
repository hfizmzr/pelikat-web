// Covers: UAT #11 (GPS tracker bottom nav clearance), #27 (saved IC editing), #30 (leaderboard physical/virtual copy)

import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { join, dirname } from 'path'
import { fileURLToPath } from 'url'

const here = dirname(fileURLToPath(import.meta.url))
const read = (...parts: string[]) =>
  readFileSync(join(here, '..', '..', ...parts), 'utf-8')

describe('UAT #11 — GPS tracker clears mobile bottom navigation', () => {
  it('hides the runner bottom nav on the full-screen tracker route', () => {
    const layout = read('src', 'app', 'runner', 'layout.tsx')
    expect(layout).toContain("pathname.startsWith('/runner/run-log/track')")
    expect(layout).toContain('{!hideBottomNav && (')
  })

  it('places the tracker overlay above z-50 chrome and respects safe-area bottom inset', () => {
    const tracker = read('src', 'components', 'gamification', 'runner-tracker.tsx')
    expect(tracker).toContain('fixed inset-0 bg-background flex flex-col z-[60]')
    expect(tracker).toContain('env(safe-area-inset-bottom)')
  })
})

describe('UAT #27 — Saved IC number can be corrected by typing', () => {
  it('offers a toggle to re-open manual IC input while keeping the stored banner and validation', () => {
    const page = read('src', 'app', 'runner', 'profile', 'page.tsx')
    expect(page).toContain('Change IC / passport number')
    expect(page).toContain('New IC / passport number')
    expect(page).toContain('editingIc')
    expect(page).toContain('IC/passport number securely stored')
    expect(page).toContain('storeEncryptedIc')
    expect(page).toContain('validateIdentityInput')
  })

  it('keeps saved/warning feedback mounted outside the edit form branch', () => {
    const page = read('src', 'app', 'runner', 'profile', 'page.tsx')
    const closeBranchIdx = page.indexOf('            )}\n\n            {icSaved && (')
    expect(closeBranchIdx).toBeGreaterThan(-1)
  })
})

describe('UAT #30 — Leaderboard wording covers both physical and virtual events', () => {
  it('fetches event_type and adapts heading/subtitle instead of always saying Virtual run rankings', () => {
    const page = read('src', 'app', 'runner', 'leaderboard', 'page.tsx')
    expect(page).toContain('event_type')
    expect(page).toContain('Rankings across physical and virtual events')
    expect(page).toContain('Race rankings by recorded distance')
    expect(page).toContain('Virtual run rankings by total distance')
    expect(page).toContain('Race and virtual run rankings across all events')
  })
})
