import { describe, expect, it } from 'vitest'
import { auditSearchFilter } from '@/lib/admin/audit-search'

describe('auditSearchFilter', () => {
  it('is off for an empty box', () => {
    expect(auditSearchFilter('  ')).toBeNull()
  })
  it('searches action and actor, with a space matching the underscore', () => {
    expect(auditSearchFilter('payout batch')).toBe(
      'action.imatch."payout[ _]batch",actor_name.imatch."payout[ _]batch",actor_email.imatch."payout[ _]batch"'
    )
  })
  it('matches the 8 characters of a target shown in the table', () => {
    expect(auditSearchFilter('D0E5E000')).toContain(
      'and(target_id.gte.d0e5e000-0000-0000-0000-000000000000,target_id.lte.d0e5e000-ffff-ffff-ffff-ffffffffffff)'
    )
  })
  it('matches a full ID exactly', () => {
    const id = 'd0e5e000-0000-4000-8000-000000000021'
    expect(auditSearchFilter(id)).toContain(`and(actor_id.gte.${id},actor_id.lte.${id})`)
  })
  it('treats wildcards, commas and quotes as plain text', () => {
    expect(auditSearchFilter('a%,b"')).toContain('action.imatch."a%,b\\""')
    expect(auditSearchFilter('*')).toContain('action.imatch."\\\\*"')
    expect(auditSearchFilter('a*b.c')).toContain('action.imatch."a\\\\*b\\\\.c"')
  })
})
