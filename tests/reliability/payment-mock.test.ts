// Covers: FR-71 (HitPay-only enforcement), migration 110 removal of mock gateway

import { describe, it, expect } from 'vitest'
import { existsSync, readFileSync } from 'fs'
import { join } from 'path'
import { getPaymentProvider, getServerPaymentProvider } from '@/lib/payments'

const read = (...parts: string[]) =>
  readFileSync(join(process.cwd(), ...parts), 'utf-8')

describe('Reliability: HitPay-Only Payment Configuration (migration 110)', () => {
  it('removes legacy mock payment module and dummy confirmation server action', () => {
    expect(existsSync(join(process.cwd(), 'src', 'lib', 'payments', 'mock.ts'))).toBe(false)
    expect(existsSync(join(process.cwd(), 'src', 'lib', 'actions', 'payments.ts'))).toBe(false)
  })

  it('defaults both client and server gates to hitpay', () => {
    const prevClient = process.env.NEXT_PUBLIC_PAYMENT_PROVIDER
    const prevServer = process.env.PAYMENT_PROVIDER
    try {
      delete process.env.NEXT_PUBLIC_PAYMENT_PROVIDER
      delete process.env.PAYMENT_PROVIDER
      expect(getPaymentProvider()).toBe('hitpay')
      expect(getServerPaymentProvider()).toBe('hitpay')
    } finally {
      if (prevClient === undefined) delete process.env.NEXT_PUBLIC_PAYMENT_PROVIDER
      else process.env.NEXT_PUBLIC_PAYMENT_PROVIDER = prevClient
      if (prevServer === undefined) delete process.env.PAYMENT_PROVIDER
      else process.env.PAYMENT_PROVIDER = prevServer
    }
  })

  it('rejects mock and unsupported providers loudly', () => {
    const prevClient = process.env.NEXT_PUBLIC_PAYMENT_PROVIDER
    const prevServer = process.env.PAYMENT_PROVIDER
    try {
      for (const bad of ['mock', 'stripe']) {
        process.env.NEXT_PUBLIC_PAYMENT_PROVIDER = bad
        expect(() => getPaymentProvider()).toThrow(/Pelikat uses "hitpay" only/)
        process.env.PAYMENT_PROVIDER = bad
        expect(() => getServerPaymentProvider()).toThrow(/Pelikat uses "hitpay" only/)
      }
    } finally {
      if (prevClient === undefined) delete process.env.NEXT_PUBLIC_PAYMENT_PROVIDER
      else process.env.NEXT_PUBLIC_PAYMENT_PROVIDER = prevClient
      if (prevServer === undefined) delete process.env.PAYMENT_PROVIDER
      else process.env.PAYMENT_PROVIDER = prevServer
    }
  })

  it('runner payment page uses HitPay exclusively with no mock fallback', () => {
    const runnerPage = read('src', 'app', 'runner', 'events', '[id]', 'payment', 'page.tsx')
    expect(runnerPage).toContain("from '@/lib/payments'")
    expect(runnerPage).not.toContain('confirmDummyPayment')
    expect(runnerPage).not.toContain('handleMockPayment')
    expect(runnerPage).not.toContain('Mock gateway')
  })

  it('migration 110 drops confirm_dummy_payment, hardens cancel_registration, and locks apply_payment_refund to service_role', () => {
    const m110 = read('supabase', 'migrations', '110_hitpay_only_and_refund_sync.sql')
    expect(m110).toContain('drop function if exists public.confirm_dummy_payment(uuid);')
    expect(m110).toContain("if v_reg.payment_status = 'paid' then")
    expect(m110).toContain("and payment_status in ('pending', 'waived')")
    expect(m110).toContain('create or replace function public.apply_payment_refund(')
    expect(m110).toContain('revoke execute on function public.apply_payment_refund(text, numeric, text, uuid) from authenticated;')
    expect(m110).toContain('grant execute on function public.apply_payment_refund(text, numeric, text, uuid) to service_role;')
  })
})
