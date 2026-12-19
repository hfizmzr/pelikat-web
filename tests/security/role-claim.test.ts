// Covers: FR-04 (role claims from app_metadata), NFR05 — role claim

import { describe, expect, it, vi } from 'vitest'
import type { User } from '@supabase/supabase-js'
import type { useRouter } from 'next/navigation'
import { getUserRole } from '@/lib/auth/requireRole'
import { redirectAfterLogin } from '@/lib/auth/redirectAfterLogin'

describe('getUserRole', () => {
  it('reads app_metadata (service-role-only)', () => {
    expect(getUserRole({ app_metadata: { role: 'admin' } })).toBe('admin')
  })

  it('ignores user-settable user_metadata role', () => {
    const user = { user_metadata: { role: 'admin' } }
    expect(getUserRole(user)).toBe('runner')
  })

  it('defaults to runner when no claim exists', () => {
    expect(getUserRole(null)).toBe('runner')
  })
})

describe('redirectAfterLogin', () => {
  it.each([
    ['admin', '/admin'],
    ['organizer', '/organizer'],
    ['expired', '/organizer/account-inactive'],
    ['runner', '/runner'],
    [undefined, '/runner'],
  ])('redirects role %s to %s', async (role, expectedPath) => {
    const push = vi.fn()
    const user = { app_metadata: role ? { role } : {} } as unknown as User
    await redirectAfterLogin(user, { push } as unknown as ReturnType<typeof useRouter>)
    expect(push).toHaveBeenCalledWith(expectedPath)
  })

  it('ignores spoofed user_metadata.role and routes to /runner', async () => {
    const push = vi.fn()
    const user = {
      app_metadata: {},
      user_metadata: { role: 'admin' },
    } as unknown as User
    await redirectAfterLogin(user, { push } as unknown as ReturnType<typeof useRouter>)
    expect(push).toHaveBeenCalledWith('/runner')
  })
})
