// Covers: FR-71 (HitPay-only enforcement), migration 110 removal of mock gateway

import { describe, it, expect } from 'vitest'
import { existsSync, readFileSync } from 'fs'
import { join } from 'path'

const read = (...parts: string[]) =>
  readFileSync(join(process.cwd(), ...parts), 'utf-8')

describe('Reliability: HitPay-Only Payment Configuration (migration 110)', () => {
  it('removes legacy mock payment module, provider gate, and dummy confirmation server action', () => {
    expect(existsSync(join(process.cwd(), 'src', 'lib', 'payments', 'mock.ts'))).toBe(false)
    expect(existsSync(join(process.cwd(), 'src', 'lib', 'payments', 'index.ts'))).toBe(false)
    expect(existsSync(join(process.cwd(), 'src', 'lib', 'actions', 'payments.ts'))).toBe(false)
  })

  it('runner payment page uses HitPay exclusively with no mock fallback', () => {
    const runnerPage = read('src', 'app', 'runner', 'events', '[id]', 'payment', 'page.tsx')
    expect(runnerPage).not.toContain('@/lib/payments')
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
