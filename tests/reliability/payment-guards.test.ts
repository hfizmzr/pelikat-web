// Covers: payments barrel re-exports & confirmed registration status guard

import { afterEach, describe, expect, it } from 'vitest'
import * as paymentsBarrel from '@/lib/payments'
import * as paymentsMock from '@/lib/payments/mock'
import { isConfirmedStatus } from '@/lib/registration-status'

describe('payments barrel re-exports (single source of truth)', () => {
  const prevClient = process.env.NEXT_PUBLIC_PAYMENT_PROVIDER
  const prevServer = process.env.PAYMENT_PROVIDER

  afterEach(() => {
    if (prevClient === undefined) delete process.env.NEXT_PUBLIC_PAYMENT_PROVIDER
    else process.env.NEXT_PUBLIC_PAYMENT_PROVIDER = prevClient
    if (prevServer === undefined) delete process.env.PAYMENT_PROVIDER
    else process.env.PAYMENT_PROVIDER = prevServer
  })

  it('re-exports the exact gate functions from payments/mock', () => {
    expect(paymentsBarrel.getPaymentProvider).toBe(paymentsMock.getPaymentProvider)
    expect(paymentsBarrel.getServerPaymentProvider).toBe(paymentsMock.getServerPaymentProvider)
  })

  it('supports mock/hitpay gates and rejects unknown providers loudly', () => {
    delete process.env.NEXT_PUBLIC_PAYMENT_PROVIDER
    delete process.env.PAYMENT_PROVIDER
    expect(paymentsBarrel.getPaymentProvider()).toBe('mock')
    expect(paymentsBarrel.getServerPaymentProvider()).toBe('mock')

    process.env.NEXT_PUBLIC_PAYMENT_PROVIDER = 'hitpay'
    process.env.PAYMENT_PROVIDER = 'hitpay'
    expect(paymentsBarrel.getPaymentProvider()).toBe('hitpay')
    expect(paymentsBarrel.getServerPaymentProvider()).toBe('hitpay')

    process.env.NEXT_PUBLIC_PAYMENT_PROVIDER = 'unknown-gw'
    expect(() => paymentsBarrel.getPaymentProvider()).toThrow(/not implemented yet/)
    process.env.PAYMENT_PROVIDER = 'unknown-gw'
    expect(() => paymentsBarrel.getServerPaymentProvider()).toThrow(/not implemented yet/)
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
