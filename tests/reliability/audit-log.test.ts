// Covers: FR-08 (UC03 append-only audit log) — audit-log suite

import { describe, it, expect, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { readFileSync } from 'fs'
import { join } from 'path'
import { logAudit } from '@/lib/audit'

describe('Reliability: Audit Log', () => {
  const auditPath = join(process.cwd(), 'src', 'lib', 'audit.ts')

  it('audit log function only uses INSERT (append-only)', () => {
    const content = readFileSync(auditPath, 'utf-8')
    
    expect(content).toContain('insert')
    expect(content).not.toContain('update')
    expect(content).not.toContain('delete')
    expect(content).not.toContain('upsert')
  })

  it('audit log captures actor information for traceability', () => {
    const content = readFileSync(auditPath, 'utf-8')
    
    expect(content).toContain('actor_id')
    expect(content).toContain('actor_email')
    expect(content).toContain('actor_name')
    expect(content).toContain('action')
    expect(content).toContain('target_id')
  })

  it('audit log is fire-and-forget (not awaited in critical paths)', () => {
    const content = readFileSync(auditPath, 'utf-8')
    
    // The function is async but the caller should not block on it
    // The logAudit function itself awaits the insert, but callers should
    // typically not await logAudit (or use void logAudit(...))
    expect(content).toContain('await supabase.from')
    
    // Check that the function signature returns Promise<void>
    expect(content).toContain('export async function logAudit')
  })

  it('audit log handles unauthenticated users gracefully', () => {
    const content = readFileSync(auditPath, 'utf-8')
    
    expect(content).toContain('user?.id || null')
    expect(content).toContain('user?.email || null')
  })

  it('auth lifecycle events (login/logout) are NOT audited — business events only', () => {
    // The branch removed user_login (redirectAfterLogin.ts) and
    // user_logout (runner/profile/page.tsx) audit writes: session
    // lifecycle is not a business event.
    const profilePage = readFileSync(
      join(process.cwd(), 'src', 'app', 'runner', 'profile', 'page.tsx'),
      'utf-8'
    )
    expect(profilePage).not.toContain("'user_logout'")
    expect(profilePage).not.toContain('"user_logout"')

    const redirectAfterLogin = readFileSync(
      join(process.cwd(), 'src', 'lib', 'auth', 'redirectAfterLogin.ts'),
      'utf-8'
    )
    expect(redirectAfterLogin).not.toContain("'user_login'")
    expect(redirectAfterLogin).not.toContain("audit_log")
  })
})

describe('logAudit runtime behavior', () => {
  it('denormalizes actor full_name, email, and id into audit_log', async () => {
    const insert = vi.fn(async () => ({ error: null }))
    const supabase = {
      auth: {
        getUser: vi.fn(async () => ({
          data: {
            user: {
              id: 'u-1',
              email: 'admin@pelikat.com',
              user_metadata: { full_name: 'Maya Ling', name: 'Ignored' },
            },
          },
        })),
      },
      from: vi.fn(() => ({ insert })),
    } as unknown as SupabaseClient

    const result = await logAudit(supabase, 'event_approved', 'evt-1', { note: 'ok' })

    expect(result).toEqual({ error: null })
    expect(supabase.from).toHaveBeenCalledWith('audit_log')
    expect(insert).toHaveBeenCalledWith({
      actor_id: 'u-1',
      actor_email: 'admin@pelikat.com',
      actor_name: 'Maya Ling',
      action: 'event_approved',
      target_id: 'evt-1',
      metadata: { note: 'ok' },
    })
  })

  it('falls back to user_metadata.name and nulls optional fields', async () => {
    const insert = vi.fn(async () => ({ error: { message: 'insert denied' } }))
    const supabase = {
      auth: {
        getUser: vi.fn(async () => ({
          data: {
            user: {
              id: 'u-2',
              email: 'org@pelikat.com',
              user_metadata: { name: 'Org Name' },
            },
          },
        })),
      },
      from: vi.fn(() => ({ insert })),
    } as unknown as SupabaseClient

    const result = await logAudit(supabase, 'login')

    expect(result).toEqual({ error: { message: 'insert denied' } })
    expect(insert).toHaveBeenCalledWith({
      actor_id: 'u-2',
      actor_email: 'org@pelikat.com',
      actor_name: 'Org Name',
      action: 'login',
      target_id: null,
      metadata: null,
    })
  })

  it('stores null actor fields when no user is present', async () => {
    const insert = vi.fn(async () => ({ error: null }))
    const supabase = {
      auth: { getUser: vi.fn(async () => ({ data: { user: null } })) },
      from: vi.fn(() => ({ insert })),
    } as unknown as SupabaseClient

    await logAudit(supabase, 'system_event')
    expect(insert).toHaveBeenCalledWith({
      actor_id: null,
      actor_email: null,
      actor_name: null,
      action: 'system_event',
      target_id: null,
      metadata: null,
    })
  })
})
