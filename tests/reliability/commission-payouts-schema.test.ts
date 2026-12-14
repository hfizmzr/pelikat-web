// Covers: Track 2 DB schema & security invariants (migration 097)

import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { join, dirname } from 'path'
import { fileURLToPath } from 'url'

const here = dirname(fileURLToPath(import.meta.url))
const migration = readFileSync(
  join(here, '..', '..', 'supabase', 'migrations', '097_commission_engine_and_payouts.sql'),
  'utf-8'
)

describe('Reliability: Track 2 Commission Engine & Payouts Schema (097)', () => {
  it('seeds percentage-only default commission keys in platform_settings', () => {
    expect(migration).toContain("'default_registration_fee_pct'")
    expect(migration).toContain("'default_merch_fee_pct'")
    expect(migration).toContain("'default_photo_fee_pct'")
  })

  it('adds 0..100 CHECK-constrained commission override columns and merch order_deadline', () => {
    expect(migration).toContain('events_platform_fee_pct_check')
    expect(migration).toContain('events_photo_fee_pct_check')
    expect(migration).toContain('race_categories_platform_fee_pct_check')
    expect(migration).toContain('merch_products_platform_fee_pct_check')
    expect(migration).toContain('add column if not exists order_deadline timestamptz')
  })

  it('guards commission override columns against non-admin writes via trigger', () => {
    expect(migration).toContain('create or replace function public.guard_commission_rate_write()')
    expect(migration).toContain('trg_guard_events_commission_write')
    expect(migration).toContain('trg_guard_categories_commission_write')
    expect(migration).toContain('trg_guard_merch_commission_write')
    expect(migration).toContain('not coalesce(public.is_admin(), false)')
  })

  it('adds immutable snapshot columns on payments and enforces immutability trigger', () => {
    expect(migration).toContain('add column if not exists gross_amount numeric(10,2)')
    expect(migration).toContain('add column if not exists fee_pct_applied numeric(5,2)')
    expect(migration).toContain('add column if not exists platform_fee_amount numeric(10,2)')
    expect(migration).toContain('add column if not exists net_organizer_amount numeric(10,2)')
    expect(migration).toContain("check (settlement_status in ('unsettled','queued','disbursed','not_applicable'))")
    expect(migration).toContain('create or replace function public.guard_payment_snapshot_immutable()')
    expect(migration).toContain('Payment commission snapshot is immutable once confirmed')
  })

  it('confirm_payment resolves COALESCE hierarchy with percentage-only deduction and zero tax', () => {
    const confirmBody = migration
      .split('create or replace function public.confirm_payment')[1]
      .split('$$;')[0]
      .replace(/--.*$/gm, '')
    expect(confirmBody).toContain('coalesce(c.platform_fee_pct, e.platform_fee_pct, v_default_reg_pct, 0.00)')
    expect(confirmBody).toContain('round(v_gross_amount * v_fee_pct / 100.0, 2)')
    expect(confirmBody).toContain('v_net_amount := v_gross_amount - v_fee_amount')
    expect(confirmBody).not.toMatch(/\bsst\b|\btax\b/i)
    expect(migration).toContain('revoke execute on function public.confirm_payment(text, text, text) from public')
    expect(migration).toContain('grant execute on function public.confirm_payment(text, text, text) to service_role')
  })

  it('creates payout_batches and payout_items with UNIQUE(payment_id) double-payout prevention', () => {
    expect(migration).toContain('create table if not exists public.payout_batches')
    expect(migration).toContain('create table if not exists public.payout_items')
    expect(migration).toContain('payment_id      uuid not null unique references public.payments(id) on delete restrict')
    expect(migration).toContain('alter table public.payout_batches force row level security')
    expect(migration).toContain('alter table public.payout_items force row level security')
  })

  it('locks payout RPCs to service_role and gates eligibility on reg_close / order_deadline', () => {
    expect(migration).toContain('e.reg_close < now()')
    expect(migration).toContain('coalesce(mp.order_deadline, e.reg_close) < now()')
    expect(migration).toContain('revoke execute on function public.generate_ready_payouts() from public, anon, authenticated')
    expect(migration).toContain('grant execute on function public.generate_ready_payouts() to service_role')
    expect(migration).toContain('revoke execute on function public.disburse_payout_batch(uuid, text, text, uuid) from public, anon, authenticated')
    expect(migration).toContain('grant execute on function public.disburse_payout_batch(uuid, text, text, uuid) to service_role')
  })
})
