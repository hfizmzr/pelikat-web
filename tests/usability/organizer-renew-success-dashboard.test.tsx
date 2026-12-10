// Covers: Track 1 — inactive organizer account notice & auto-redirect when active

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'

const h = vi.hoisted(() => ({
  push: vi.fn(),
  replace: vi.fn(),
  signOut: vi.fn(async () => ({})),
  orgData: {
    id: 'org-1',
    name: 'Pelikat Org',
    slug: 'pelikat-org',
    contact_email: 'org@example.com',
    is_active: false,
  } as Record<string, unknown> | null,
}))

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: h.push,
    replace: h.replace,
    back: vi.fn(),
    refresh: vi.fn(),
  }),
}))

vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({
    auth: {
      getUser: async () => ({
        data: { user: { id: 'u-1', app_metadata: { role: 'expired', organizer_id: 'org-1' } } },
      }),
      signOut: h.signOut,
    },
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: h.orgData, error: null }),
        }),
      }),
    }),
  }),
}))

import AccountInactivePage from '@/app/organizer/account-inactive/page'

beforeEach(() => {
  h.push.mockClear()
  h.replace.mockClear()
  h.signOut.mockClear()
  h.orgData = {
    id: 'org-1',
    name: 'Pelikat Org',
    slug: 'pelikat-org',
    contact_email: 'org@example.com',
    is_active: false,
  }
})
afterEach(() => cleanup())

describe('AccountInactivePage', () => {
  it('renders inactive account notice and support email for inactive organizer', async () => {
    render(<AccountInactivePage />)

    expect(await screen.findByText('Account inactive')).toBeInTheDocument()
    expect(screen.getByText('Pelikat Org')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Contact admin/i })).toHaveAttribute(
      'href',
      expect.stringContaining('mailto:admin@pelikat.com')
    )
  })

  it('redirects to /organizer when the account is already active', async () => {
    h.orgData = {
      id: 'org-1',
      name: 'Pelikat Org',
      slug: 'pelikat-org',
      contact_email: 'org@example.com',
      is_active: true,
    }
    render(<AccountInactivePage />)

    await waitFor(() => expect(h.replace).toHaveBeenCalledWith('/organizer'))
  })

  it('signs out and navigates to login with switchAccount=1', async () => {
    render(<AccountInactivePage />)
    fireEvent.click(await screen.findByRole('button', { name: /Sign out/i }))

    await waitFor(() => {
      expect(h.signOut).toHaveBeenCalledTimes(1)
      expect(h.push).toHaveBeenCalledWith('/login?switchAccount=1')
    })
  })
})
