// Covers: payments barrel re-exports (HitPay-only) & confirmed registration status guard

import { afterEach, describe, expect, it } from 'vitest'
import * as paymentsBarrel from '@/lib/payments'
import { isConfirmedStatus } from '@/lib/registration-status'

describe('payments provider gate (HitPay-only)', () => {
  const prevClient = process.env.NEXT_PUBLIC_PAYMENT_PROVIDER
  const prevServer = process.env.PAYMENT_PROVIDER

  afterEach(() => {
    if (prevClient === undefined) delete process.env.NEXT_PUBLIC_PAYMENT_PROVIDER
    else process.env.NEXT_PUBLIC_PAYMENT_PROVIDER = prevClient
    if (prevServer === undefined) delete process.env.PAYMENT_PROVIDER
    else process.env.PAYMENT_PROVIDER = prevServer
  })

  it('defaults to hitpay and rejects mock or unknown providers loudly', () => {
    delete process.env.NEXT_PUBLIC_PAYMENT_PROVIDER
    delete process.env.PAYMENT_PROVIDER
    expect(paymentsBarrel.getPaymentProvider()).toBe('hitpay')
    expect(paymentsBarrel.getServerPaymentProvider()).toBe('hitpay')

    process.env.NEXT_PUBLIC_PAYMENT_PROVIDER = 'hitpay'
    process.env.PAYMENT_PROVIDER = 'hitpay'
    expect(paymentsBarrel.getPaymentProvider()).toBe('hitpay')
    expect(paymentsBarrel.getServerPaymentProvider()).toBe('hitpay')

    for (const bad of ['mock', 'stripe', 'unknown-gw']) {
      process.env.NEXT_PUBLIC_PAYMENT_PROVIDER = bad
      expect(() => paymentsBarrel.getPaymentProvider()).toThrow(/not supported/i)
      process.env.PAYMENT_PROVIDER = bad
      expect(() => paymentsBarrel.getServerPaymentProvider()).toThrow(/not supported/i)
    }
  })
})

describe('isConfirmedStatus', () => {
  it('recognizes only paid and waived registration statuses as confirmed', () => {
    expect(isConfirmedStatus('paid')).toBe(true)
    expect(isConfirmedStatus('waived')).toBe(true)
    for (const status of ['pending', 'refunded', 'cancelled', '', null, undefined]) {
      expect(isConfirmedStatus(status)).toBe(false)
    }
  })
})
