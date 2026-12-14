// Covers: Track 2 percentage-only commission math & validation

import { describe, it, expect } from 'vitest'
import { computeCommissionSplit, parseFeePct } from '@/lib/admin/commissions'

describe('Reliability: Track 2 commission math', () => {
  it('deducts percentage-only fee from listed price with zero tax', () => {
    expect(computeCommissionSplit(100, 5)).toEqual({
      grossAmount: 100,
      feePctApplied: 5,
      platformFeeAmount: 5,
      netOrganizerAmount: 95,
    })
  })

  it('rounds half-cent boundaries cleanly and keeps gross = fee + net', () => {
    const split1 = computeCommissionSplit(10.1, 5)
    expect(split1.platformFeeAmount).toBe(0.51)
    expect(split1.netOrganizerAmount).toBe(9.59)
    expect(Number((split1.platformFeeAmount + split1.netOrganizerAmount).toFixed(2))).toBe(10.1)

    const split2 = computeCommissionSplit(19.99, 7.5)
    expect(split2.platformFeeAmount).toBe(1.5)
    expect(split2.netOrganizerAmount).toBe(18.49)
    expect(Number((split2.platformFeeAmount + split2.netOrganizerAmount).toFixed(2))).toBe(19.99)
  })

  it('handles 0% and 100% boundaries accurately', () => {
    expect(computeCommissionSplit(88.5, 0)).toEqual({
      grossAmount: 88.5,
      feePctApplied: 0,
      platformFeeAmount: 0,
      netOrganizerAmount: 88.5,
    })
    expect(computeCommissionSplit(88.5, 100)).toEqual({
      grossAmount: 88.5,
      feePctApplied: 100,
      platformFeeAmount: 88.5,
      netOrganizerAmount: 0,
    })
  })

  it('validates and rounds 0..100 fee percentages to 2dp', () => {
    expect(parseFeePct(0)).toEqual({ ok: true, value: 0 })
    expect(parseFeePct(100)).toEqual({ ok: true, value: 100 })
    expect(parseFeePct(5.556)).toEqual({ ok: true, value: 5.56 })
    expect(parseFeePct('12.5')).toEqual({ ok: true, value: 12.5 })
    expect(parseFeePct(null, { allowNull: true })).toEqual({ ok: true, value: null })

    for (const bad of [-0.01, 100.01, Number.NaN, true, '', undefined, null]) {
      expect(parseFeePct(bad).ok).toBe(false)
    }
  })
})
