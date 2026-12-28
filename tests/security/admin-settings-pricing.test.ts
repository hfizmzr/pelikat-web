// Covers: FR-02 / Track 1 — admin settings security (post-subscription removal)

import { describe, it, expect, vi, beforeEach } from 'vitest'

/**
 * /api/admin/settings PATCH — admin authorization, UPDATE-only path,
 * unknown-key 404, and no app-level audit_log double-write.
 */

const { createClient } = vi.hoisted(() => ({ createClient: vi.fn() }))
vi.mock('@/lib/supabase/server', () => ({ createClient }))

const adminUser = { id: 'admin-1', app_metadata: { role: 'admin' } }
const runnerUser = { id: 'runner-1', app_metadata: {} }

const settingsEq = vi.fn(async () => ({ error: null, count: 1 }))
const settingsUpdate = vi.fn(() => ({ eq: settingsEq }))
const auditInsert = vi.fn()
const mockSupabase = {
  auth: { getUser: vi.fn() },
  from: vi.fn((table: string) => {
    if (table === 'platform_settings') return { update: settingsUpdate }
    if (table === 'audit_log') return { insert: auditInsert }
    throw new Error(`unexpected table ${table}`)
  }),
}

import { PATCH as settingsPATCH } from '@/app/api/admin/settings/route'

const req = (body: unknown) =>
  new Request('http://localhost/api/admin/settings', {
    method: 'PATCH',
    body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json' },
  })

beforeEach(() => {
  vi.clearAllMocks()
  createClient.mockResolvedValue(mockSupabase)
  mockSupabase.auth.getUser.mockResolvedValue({ data: { user: adminUser } })
})

describe('Security: /api/admin/settings PATCH', () => {
  it('401s an unauthenticated caller before any write', async () => {
    mockSupabase.auth.getUser.mockResolvedValueOnce({ data: { user: null } })
    const response = await settingsPATCH(req({ settings: { platform_name: 'Pelikat' } }))
    expect(response.status).toBe(401)
    expect(settingsUpdate).not.toHaveBeenCalled()
  })

  it('403s a non-admin caller before any write', async () => {
    mockSupabase.auth.getUser.mockResolvedValueOnce({ data: { user: runnerUser } })
    const response = await settingsPATCH(req({ settings: { platform_name: 'Pelikat' } }))
    expect(response.status).toBe(403)
    expect(settingsUpdate).not.toHaveBeenCalled()
  })

  it('persists valid settings via UPDATE with updated_by', async () => {
    const response = await settingsPATCH(req({ settings: { feature_photo_ai: true } }))
    expect(response.status).toBe(200)
    const [payload, options] = settingsUpdate.mock.calls[0]
    expect(payload.value).toBe(true)
    expect(payload.updated_by).toBe('admin-1')
    expect(options).toEqual({ count: 'exact' })
    expect(settingsEq).toHaveBeenCalledWith('key', 'feature_photo_ai')
  })

  it('writes nothing when one rate is invalid', async () => {
    const response = await settingsPATCH(
      req({ settings: { platform_name: 'Pelikat', default_merch_fee_pct: 150 } })
    )
    expect(response.status).toBe(400)
    expect(settingsUpdate).not.toHaveBeenCalled()
  })

  it('says which settings were saved when a later one fails', async () => {
    settingsEq.mockResolvedValueOnce({ error: null, count: 1 }).mockResolvedValueOnce({ error: null, count: 0 })
    const response = await settingsPATCH(req({ settings: { platform_name: 'Pelikat', nope: 1 } }))
    const body = await response.json()
    expect(body.success).toBe(false)
    expect(body.error).toContain('Only some settings were saved (platform_name)')
  })

  it('404s an unknown setting key cleanly (no RLS 500)', async () => {
    settingsEq.mockResolvedValueOnce({ error: null, count: 0 })
    const response = await settingsPATCH(req({ settings: { nonexistent_setting: true } }))
    expect(response.status).toBe(404)
    const body = await response.json()
    expect(body.error).toBe('Unknown setting key: nonexistent_setting')
  })

  it('NO app-level audit double-write: platform_settings updates log only through the DB trigger', async () => {
    await settingsPATCH(req({ settings: { platform_name: 'Pelikat' } }))
    expect(settingsUpdate).toHaveBeenCalled()
    expect(auditInsert).not.toHaveBeenCalled()
  })
})
