// Covers: UC03 / FR-07 — admin platform-wide registration count helper

import type { SupabaseClient } from '@supabase/supabase-js'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = {
  from: vi.fn(),
  select: vi.fn(),
}

vi.mock('@/lib/supabase/service-role', () => ({
  supabaseAdmin: {
    from: (...args: unknown[]) => mocks.from(...args),
  },
}))

const { countAllRegistrationsForAdmin } = await import('@/lib/supabase/admin-counts')

function makeSession(getUserImpl: () => Promise<{ data: { user: unknown } }>) {
  return { auth: { getUser: vi.fn(getUserImpl) } } as unknown as SupabaseClient
}

describe('countAllRegistrationsForAdmin (UC03 / FR-07)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.select.mockResolvedValue({ count: 128, error: null })
    mocks.from.mockReturnValue({ select: mocks.select })
  })

  it('returns the head-only exact registration count for an admin user', async () => {
    const session = makeSession(async () => ({
      data: { user: { id: 'admin-1', app_metadata: { role: 'admin' } } },
    }))

    const result = await countAllRegistrationsForAdmin(session)

    expect(result).toBe(128)
    expect(mocks.from).toHaveBeenCalledWith('registrations')
    expect(mocks.select).toHaveBeenCalledWith('id', { count: 'exact', head: true })
  })

  it('preserves a legitimate zero count instead of coercing to null', async () => {
    mocks.select.mockResolvedValue({ count: 0, error: null })
    const session = makeSession(async () => ({
      data: { user: { id: 'admin-1', app_metadata: { role: 'admin' } } },
    }))

    await expect(countAllRegistrationsForAdmin(session)).resolves.toBe(0)
  })

  it('returns null for non-admin roles and null user without hitting supabaseAdmin', async () => {
    const nonAdmins = [
      null,
      { id: 'u1', app_metadata: {} },
      { id: 'u2', app_metadata: { role: 'runner' } },
      { id: 'u3', app_metadata: { role: 'organizer' } },
      { id: 'u4', app_metadata: { role: 'expired' } },
      // Spoofed user_metadata must never grant admin access.
      { id: 'u5', app_metadata: { role: 'runner' }, user_metadata: { role: 'admin' } },
    ]

    for (const user of nonAdmins) {
      const session = makeSession(async () => ({ data: { user } }))
      await expect(countAllRegistrationsForAdmin(session)).resolves.toBeNull()
    }

    expect(mocks.from).not.toHaveBeenCalled()
    expect(mocks.select).not.toHaveBeenCalled()
  })

  it('fails closed to null when supabaseAdmin returns a database error', async () => {
    mocks.select.mockResolvedValue({ count: 50, error: { message: 'db down' } })
    const session = makeSession(async () => ({
      data: { user: { id: 'admin-1', app_metadata: { role: 'admin' } } },
    }))

    await expect(countAllRegistrationsForAdmin(session)).resolves.toBeNull()
  })

  it('fails closed to null when session.auth.getUser throws', async () => {
    const session = makeSession(async () => {
      throw new Error('auth service unreachable')
    })

    await expect(countAllRegistrationsForAdmin(session)).resolves.toBeNull()
    expect(mocks.from).not.toHaveBeenCalled()
  })

  it('fails closed to null when supabaseAdmin.from throws', async () => {
    mocks.from.mockImplementation(() => {
      throw new Error('SUPABASE_SERVICE_ROLE_KEY not set')
    })
    const session = makeSession(async () => ({
      data: { user: { id: 'admin-1', app_metadata: { role: 'admin' } } },
    }))

    await expect(countAllRegistrationsForAdmin(session)).resolves.toBeNull()
  })
})
