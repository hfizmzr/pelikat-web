import { createClient } from '@/lib/supabase/server'
import { getUserRole } from '@/lib/auth/requireRole'
import { NextResponse } from 'next/server'

export const COMMISSION_SETTING_KEYS = new Set([
  'default_registration_fee_pct',
  'default_merch_fee_pct',
  'default_photo_fee_pct',
])

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function isValidUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_RE.test(value.trim())
}

export function formatMYR(amount: number): string {
  return `RM ${Number(amount || 0).toLocaleString('en-MY', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`
}

/** Validate and normalize a percentage rate (0..100, rounded to 2dp). */
export function parseFeePct(
  raw: unknown,
  options: { allowNull?: boolean } = {}
): { ok: true; value: number | null } | { ok: false; error: string } {
  if (raw === null) {
    return options.allowNull
      ? { ok: true, value: null }
      : { ok: false, error: 'Commission percentage must be between 0 and 100' }
  }
  if (typeof raw === 'boolean' || (typeof raw === 'string' && raw.trim() === '') || raw === undefined) {
    return { ok: false, error: 'Commission percentage must be a number between 0 and 100' }
  }
  const num = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : Number.NaN
  if (!Number.isFinite(num) || num < 0 || num > 100) {
    return { ok: false, error: 'Commission percentage must be between 0 and 100' }
  }
  return { ok: true, value: Math.round(num * 100) / 100 }
}

/** Deduct percentage-only fee from listed gross price (no tax). */
export function computeCommissionSplit(grossAmount: number, feePct: number) {
  const grossCents = Math.round(grossAmount * 100)
  const pctBps = Math.round(Math.min(Math.max(feePct, 0), 100) * 100)
  const feeCents = Math.round((grossCents * pctBps) / 10000)
  const netCents = grossCents - feeCents
  return {
    grossAmount: grossCents / 100,
    feePctApplied: pctBps / 100,
    platformFeeAmount: feeCents / 100,
    netOrganizerAmount: netCents / 100,
  }
}

export async function requireAdmin() {
  const supabase = await createClient()
  const { data: authData } = await supabase.auth.getUser()

  if (!authData.user) {
    return {
      error: NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 }),
    }
  }

  if (getUserRole(authData.user) !== 'admin') {
    return {
      error: NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 }),
    }
  }

  return { supabase, user: authData.user }
}
