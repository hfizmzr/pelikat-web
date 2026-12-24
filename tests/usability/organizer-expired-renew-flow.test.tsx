// Covers: FR-05 / Track 1 — organizer layout active-account routing guards

import { describe, it, expect, vi, beforeEach, afterEach, beforeAll } from 'vitest'
import { render, act, cleanup, waitFor } from '@testing-library/react'

const push = vi.fn()
const replace = vi.fn()

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace, back: vi.fn() }),
  usePathname: () => window.__orgTestPathname,
}))

vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({
    auth: {
      getSession: async () => ({ data: { session: null } }),
      getUser: async () => {
        return {
          data: { user: { id: 'u-1', app_metadata: { role: window.__orgTestRole } } },
        }
      },
    },
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: window.__orgTestOrg, error: null }),
        }),
      }),
    }),
  }),
}))

vi.mock('@/components/layout/organizer-sidebar', () => ({
  OrganizerSidebar: () => null,
  OrganizerMobileNav: () => null,
}))
vi.mock('@/components/ui/sonner', () => ({ Toaster: () => null }))
vi.mock('@/components/theme-toggle', () => ({ ThemeToggle: () => null }))

import OrganizerLayout from '@/app/organizer/layout'

declare global {
  var __orgTestPathname: string | undefined
  var __orgTestRole: string | undefined
  var __orgTestOrg: Record<string, unknown> | null | undefined
}

function renderLayout(
  pathname: string,
  role: string,
  org: Record<string, unknown> | null
) {
  window.__orgTestPathname = pathname
  window.__orgTestRole = role
  window.__orgTestOrg = org
  return render(<OrganizerLayout>child</OrganizerLayout>)
}

function settle() {
  return act(async () => {
    await new Promise((r) => setTimeout(r, 50))
  })
}

beforeAll(() => {
  if (!window.matchMedia) {
    window.matchMedia = ((q: string) => ({
      matches: false,
      media: q,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })) as unknown as typeof window.matchMedia
  }
})

describe('organizer layout routing guards', () => {
  beforeEach(() => {
    push.mockClear()
  })
  afterEach(() => cleanup())

  it('inactive organizer may stay on /organizer/account-inactive', async () => {
    renderLayout('/organizer/account-inactive', 'expired', { is_active: false })
    await settle()
    expect(push).not.toHaveBeenCalled()
  })

  it('inactive organizer elsewhere bounces to /organizer/account-inactive', async () => {
    renderLayout('/organizer/events', 'expired', { is_active: false })
    await waitFor(() => expect(push).toHaveBeenCalledWith('/organizer/account-inactive'))
  })

  it('stale expired role after admin activation (is_active = true) is not bounced', async () => {
    renderLayout('/organizer', 'expired', { is_active: true })
    await settle()
    expect(push).not.toHaveBeenCalled()
  })

  it('active organizer on /organizer is not bounced to retired payment page', async () => {
    renderLayout('/organizer', 'organizer', { is_active: true })
    await settle()
    expect(push).not.toHaveBeenCalled()
  })
})

describe('organizer layout on a phone', () => {
  const userAgent = navigator.userAgent
  beforeEach(() => {
    replace.mockClear()
    Object.defineProperty(navigator, 'userAgent', { value: 'Android Mobile', configurable: true })
  })
  afterEach(() => {
    cleanup()
    Object.defineProperty(navigator, 'userAgent', { value: userAgent, configurable: true })
  })

  it.each(['/organizer/apply', '/organizer/account-inactive'])('stays on %s', async (path) => {
    renderLayout(path, 'expired', { is_active: false })
    await settle()
    expect(replace).not.toHaveBeenCalled()
  })

  it('still opens the phone console for the other pages', async () => {
    renderLayout('/organizer', 'organizer', { is_active: true })
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/organizer/mobile'))
  })
})
