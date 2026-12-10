// Covers: FR-01, FR-02 / Track 1 — organizer onboarding T&C, bank encryption & subscription retirement

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'

const { fetchDjangoApi, requireAuth, adminInsert, adminInvoke, ownerUpdate, ownerEq } = vi.hoisted(() => ({
  fetchDjangoApi: vi.fn(),
  requireAuth: vi.fn(),
  adminInsert: vi.fn(),
  adminInvoke: vi.fn(),
  ownerUpdate: vi.fn(),
  ownerEq: vi.fn(),
}))

vi.mock('@/lib/django', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/django')>()
  return { ...actual, fetchDjangoApi }
})
vi.mock('@/lib/auth/requireUser', () => ({ requireAuth }))
vi.mock('@/lib/supabase/service-role', () => ({
  supabaseAdmin: {
    from: vi.fn(() => ({ insert: adminInsert })),
    functions: { invoke: adminInvoke },
  },
}))

import {
  submitOrganizerApplication,
  updateOrganizerBankDetails,
} from '@/lib/actions/organizer'
import { ORGANIZER_TERMS_VERSION } from '@/lib/organizer-terms'

beforeEach(() => {
  vi.clearAllMocks()
  adminInsert.mockResolvedValue({ error: null })
  adminInvoke.mockResolvedValue({ data: { success: true }, error: null })
  ownerEq.mockResolvedValue({ error: null })
  ownerUpdate.mockReturnValue({ eq: ownerEq })
  requireAuth.mockResolvedValue({
    user: { id: 'u-1', app_metadata: { organizer_id: 'org-uuid-1' } },
    supabase: {
      from: vi.fn(() => ({ update: ownerUpdate })),
    },
  })
})

describe('Track 1: Organizer onboarding & bank encryption', () => {
  it('rejects application when Organizer T&C is not accepted', async () => {
    const res = await submitOrganizerApplication({
      name: 'Klub Lari KL',
      email: 'org@example.com',
      termsAccepted: false,
      bankName: 'Maybank',
      bankAccountHolder: 'Klub Lari KL',
      bankAccountNumber: '514012345678',
    })
    expect(res).toEqual({
      ok: false,
      error: 'You must accept the Organizer Terms & Conditions.',
    })
    expect(fetchDjangoApi).not.toHaveBeenCalled()
    expect(adminInsert).not.toHaveBeenCalled()
  })

  it('rejects invalid bank account numbers before calling Django or DB', async () => {
    const res = await submitOrganizerApplication({
      name: 'Klub Lari KL',
      email: 'org@example.com',
      termsAccepted: true,
      bankName: 'Maybank',
      bankAccountHolder: 'Klub Lari KL',
      bankAccountNumber: '123',
    })
    expect(res.ok).toBe(false)
    expect(fetchDjangoApi).not.toHaveBeenCalled()
    expect(adminInsert).not.toHaveBeenCalled()
  })

  it('encrypts bank account via Django AES-256-GCM and persists T&C metadata with is_active=false', async () => {
    fetchDjangoApi.mockResolvedValueOnce({
      status: 'ok',
      bank_account_no_encrypted: '{"ver":2,"iv":"a","ct":"b","tag":"c"}',
    })

    const res = await submitOrganizerApplication({
      name: 'Klub Lari KL',
      email: 'ORG@Example.com',
      termsAccepted: true,
      bankName: 'Maybank',
      bankAccountHolder: 'Klub Lari KL Sdn Bhd',
      bankAccountNumber: '5140-1234-5678',
      siteUrl: 'https://pelikat.example.com',
    })

    expect(res).toEqual({ ok: true })
    expect(fetchDjangoApi).toHaveBeenCalledWith(
      '/ai/documents/encrypt-bank',
      expect.objectContaining({ method: 'POST' })
    )
    const djangoBody = JSON.parse(fetchDjangoApi.mock.calls[0][1].body)
    expect(djangoBody.account_number).toBe('514012345678')
    expect(typeof djangoBody.organizer_id).toBe('string')

    const inserted = adminInsert.mock.calls[0][0]
    expect(inserted).toMatchObject({
      id: djangoBody.organizer_id,
      name: 'Klub Lari KL',
      slug: 'klub-lari-kl',
      contact_email: 'org@example.com',
      is_active: false,
      terms_version: ORGANIZER_TERMS_VERSION,
      bank_name: 'Maybank',
      bank_account_holder: 'Klub Lari KL Sdn Bhd',
      bank_account_no_encrypted: '{"ver":2,"iv":"a","ct":"b","tag":"c"}',
    })
    expect(typeof inserted.terms_accepted_at).toBe('string')
  })

  it('updateOrganizerBankDetails updates bank_name & holder without re-encrypting when account number is omitted', async () => {
    const res = await updateOrganizerBankDetails({
      bankName: 'CIMB Bank',
      bankAccountHolder: 'Klub Lari KL',
    })
    expect(res).toEqual({ ok: true, hasEncryptedAccount: false })
    expect(fetchDjangoApi).not.toHaveBeenCalled()
    expect(ownerUpdate).toHaveBeenCalledWith({
      bank_name: 'CIMB Bank',
      bank_account_holder: 'Klub Lari KL',
    })
    expect(ownerEq).toHaveBeenCalledWith('id', 'org-uuid-1')
  })

  it('updateOrganizerBankDetails encrypts new account number when provided', async () => {
    fetchDjangoApi.mockResolvedValueOnce({
      status: 'ok',
      bank_account_no_encrypted: '{"ver":2,"iv":"x","ct":"y","tag":"z"}',
    })

    const res = await updateOrganizerBankDetails({
      bankName: 'CIMB Bank',
      bankAccountHolder: 'Klub Lari KL',
      bankAccountNumber: '8001234567',
    })
    expect(res).toEqual({ ok: true, hasEncryptedAccount: true })
    expect(ownerUpdate).toHaveBeenCalledWith({
      bank_name: 'CIMB Bank',
      bank_account_holder: 'Klub Lari KL',
      bank_account_no_encrypted: '{"ver":2,"iv":"x","ct":"y","tag":"z"}',
    })
  })
})

describe('Track 1: Migration 096 schema & RLS invariants', () => {
  const migration = readFileSync(
    join(process.cwd(), 'supabase', 'migrations', '096_remove_subscription_add_org_tc_bank.sql'),
    'utf-8'
  )

  it('unschedules deactivate-expired-organizers safely', () => {
    expect(migration).toContain("cron.unschedule('deactivate-expired-organizers')")
    expect(migration).toContain('exception when others then')
  })

  it('adds T&C and bank detail columns to organizers', () => {
    for (const col of [
      'terms_accepted_at timestamptz',
      'terms_version text',
      'bank_name text',
      'bank_account_holder text',
      'bank_account_no_encrypted text',
    ]) {
      expect(migration).toContain(col)
    }
  })

  it('prevents non-admin organizer self-update from escalating is_active', () => {
    expect(migration).toContain('guard_organizer_privileged_columns')
    expect(migration).toContain('new.is_active is distinct from old.is_active')
  })

  it('updates REPC and merch active-organizer message while keeping is_active gating', () => {
    expect(migration).toContain("'Organizer account is not active'")
    expect(migration).not.toContain("'Organizer subscription is not active'")
    expect(migration).toContain('o.is_active')
  })
})
