'use server'

import { fetchDjangoApi } from '@/lib/django'
import { requireAuth } from '@/lib/auth/requireUser'
import { supabaseAdmin } from '@/lib/supabase/service-role'
import { ORGANIZER_TERMS_VERSION } from '@/lib/organizer-terms'

function generateSlug(value: string) {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '')
}

function normalizeBankAccount(value: string): string {
  return value.replace(/[\s-]+/g, '').trim()
}

async function encryptBankAccount(accountNumber: string, organizerId: string): Promise<string> {
  const res: { bank_account_no_encrypted?: unknown } = await fetchDjangoApi(
    '/ai/documents/encrypt-bank',
    {
      method: 'POST',
      body: JSON.stringify({
        account_number: accountNumber,
        organizer_id: organizerId,
      }),
    }
  )
  if (typeof res.bank_account_no_encrypted !== 'string' || !res.bank_account_no_encrypted) {
    throw new Error('Could not encrypt bank account number')
  }
  return res.bank_account_no_encrypted
}

export async function submitOrganizerApplication(input: {
  name: string
  email: string
  eventName?: string
  eventDescription?: string
  termsAccepted: boolean
  bankName: string
  bankAccountHolder: string
  bankAccountNumber: string
  siteUrl?: string
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const name = input.name.trim()
  const email = input.email.trim().toLowerCase()
  const bankName = input.bankName.trim()
  const bankAccountHolder = input.bankAccountHolder.trim()
  const normalizedAccount = normalizeBankAccount(input.bankAccountNumber)

  if (!name || !email) {
    return { ok: false, error: 'Organizer name and contact email are required.' }
  }
  if (!input.termsAccepted) {
    return { ok: false, error: 'You must accept the Organizer Terms & Conditions.' }
  }
  if (!bankName || !bankAccountHolder || !/^[0-9]{6,25}$/.test(normalizedAccount)) {
    return {
      ok: false,
      error: 'Please enter valid payout bank details (6 to 25 digits for account number).',
    }
  }

  const slug = generateSlug(name)
  if (!slug) {
    return { ok: false, error: 'Organizer name must contain letters or numbers.' }
  }

  const organizerId = crypto.randomUUID()
  let encryptedAccount: string
  try {
    encryptedAccount = await encryptBankAccount(normalizedAccount, organizerId)
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to secure bank account number.',
    }
  }

  const { error: insertError } = await supabaseAdmin.from('organizers').insert({
    id: organizerId,
    name,
    slug,
    contact_email: email,
    is_active: false,
    terms_accepted_at: new Date().toISOString(),
    terms_version: ORGANIZER_TERMS_VERSION,
    bank_name: bankName,
    bank_account_holder: bankAccountHolder,
    bank_account_no_encrypted: encryptedAccount,
  })

  if (insertError) {
    if (insertError.message.includes('duplicate')) {
      return { ok: false, error: 'An organizer with this name or email already exists.' }
    }
    return { ok: false, error: insertError.message }
  }

  supabaseAdmin.functions
    .invoke('notify-organizer-application', {
      body: {
        organizerName: name,
        organizerEmail: email,
        eventName: input.eventName?.trim() || '',
        eventDescription: input.eventDescription?.trim() || '',
        siteUrl: input.siteUrl || '',
      },
    })
    .catch((err) => {
      console.error('notify-organizer-application error:', err)
    })

  return { ok: true }
}

export async function updateOrganizerBankDetails(input: {
  bankName: string
  bankAccountHolder: string
  bankAccountNumber?: string
}): Promise<{ ok: true; hasEncryptedAccount: boolean } | { ok: false; error: string }> {
  const { supabase, user } = await requireAuth()
  const organizerId = user.app_metadata?.organizer_id
  if (typeof organizerId !== 'string' || !organizerId) {
    return { ok: false, error: 'Not signed in as an organizer.' }
  }

  const bankName = input.bankName.trim()
  const bankAccountHolder = input.bankAccountHolder.trim()
  if (!bankName || !bankAccountHolder) {
    return { ok: false, error: 'Bank name and account holder name are required.' }
  }

  const update: Record<string, string> = {
    bank_name: bankName,
    bank_account_holder: bankAccountHolder,
  }

  const rawAcc = input.bankAccountNumber?.trim() || ''
  if (rawAcc) {
    const normalized = normalizeBankAccount(rawAcc)
    if (!/^[0-9]{6,25}$/.test(normalized)) {
      return { ok: false, error: 'Bank account number must be 6 to 25 digits.' }
    }
    try {
      update.bank_account_no_encrypted = await encryptBankAccount(normalized, organizerId)
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to encrypt bank account number.',
      }
    }
  }

  const { error } = await supabase
    .from('organizers')
    .update(update)
    .eq('id', organizerId)

  if (error) {
    return { ok: false, error: error.message || 'Failed to save payout bank details.' }
  }

  return { ok: true, hasEncryptedAccount: Boolean(update.bank_account_no_encrypted) }
}
