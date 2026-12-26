// Covers: confirmed registration status guard

import { describe, expect, it } from 'vitest'
import { isConfirmedStatus } from '@/lib/registration-status'

describe('isConfirmedStatus', () => {
  it('recognizes only paid and waived registration statuses as confirmed', () => {
    expect(isConfirmedStatus('paid')).toBe(true)
    expect(isConfirmedStatus('waived')).toBe(true)
    for (const status of ['pending', 'refunded', 'cancelled', '', null, undefined]) {
      expect(isConfirmedStatus(status)).toBe(false)
    }
  })
})
