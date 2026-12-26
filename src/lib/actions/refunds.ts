'use server'

import { revalidatePath } from 'next/cache'
import { requireAuth } from '@/lib/auth/requireUser'
import { supabaseAdmin } from '@/lib/supabase/service-role'
import { DjangoApiError, fetchDjangoApi } from '@/lib/django'

export type CancelRegistrationResult =
  | { ok: true; refunded: boolean; message: string }
  | { ok: false; error: string; manualRefundRequired?: boolean }

/**
 * Runner self-cancellation:
 * - Unpaid ('pending') / free ('waived') registrations delete via the
 *   cancel_registration RPC.
 * - Paid ('paid') registrations trigger a full HitPay refund through Django
 *   and keep the registration row with payment_status = 'refunded'.
 * - Non-API-refundable rails (e.g. DuitNow QR) refuse cancellation and
 *   direct the runner to contact the organizer or Pelikat support.
 */
export async function cancelRunnerRegistration(
  eventId: string
): Promise<CancelRegistrationResult> {
  const { supabase, user } = await requireAuth()

  const { data: profile } = await supabase
    .from('runner_profiles')
    .select('id')
    .eq('user_id', user.id)
    .single()

  if (!profile) return { ok: false, error: 'Runner profile not found.' }

  const { data: registration } = await supabase
    .from('registrations')
    .select('id, payment_status, checked_in')
    .eq('event_id', eventId)
    .eq('runner_id', profile.id)
    .single()

  if (!registration) return { ok: false, error: 'Registration not found.' }

  if (registration.checked_in) {
    return { ok: false, error: 'Cannot cancel after check-in.' }
  }

  if (registration.payment_status === 'refunded') {
    return { ok: false, error: 'This registration has already been refunded.' }
  }

  if (registration.payment_status === 'paid') {
    const { data: payment } = await supabaseAdmin
      .from('payments')
      .select('id, provider_request_id, status, settlement_status, payment_rail')
      .eq('registration_id', registration.id)
      .eq('order_type', 'registration')
      .eq('status', 'completed')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()

    if (!payment?.provider_request_id) {
      return {
        ok: false,
        error:
          'No refundable payment record was found. Please contact the organizer or Pelikat support.',
      }
    }

    if (payment.settlement_status === 'queued' || payment.settlement_status === 'disbursed') {
      return {
        ok: false,
        error:
          'This payment has already been queued or settled for payout and cannot be self-cancelled. Please contact the organizer or Pelikat support.',
      }
    }

    try {
      await fetchDjangoApi('/payments/refund', {
        method: 'POST',
        body: JSON.stringify({
          provider_request_id: payment.provider_request_id,
          actor_id: user.id,
        }),
      })
    } catch (e) {
      if (e instanceof DjangoApiError) {
        const reason = e.body?.refund_blocked_reason
        if (reason === 'manual_disbursement' || /manual disbursement/i.test(e.message)) {
          return {
            ok: false,
            manualRefundRequired: true,
            error:
              'This payment method (such as DuitNow QR) does not support automatic refunds. Your registration was not cancelled — please contact the organizer or Pelikat support for a manual refund.',
          }
        }
        return {
          ok: false,
          error:
            'Could not process your refund through HitPay. Your registration was not cancelled — please try again or contact support.',
        }
      }
      return {
        ok: false,
        error:
          'Could not reach the payment service. Your registration was not cancelled — please try again.',
      }
    }

    revalidatePath(`/runner/events/${eventId}`)
    revalidatePath('/runner')
    return {
      ok: true,
      refunded: true,
      message: 'Registration cancelled and a full refund has been initiated via HitPay.',
    }
  }

  const { error } = await supabase.rpc('cancel_registration', {
    p_registration_id: registration.id,
  })

  if (error) return { ok: false, error: error.message }

  revalidatePath(`/runner/events/${eventId}`)
  revalidatePath('/runner')
  return { ok: true, refunded: false, message: 'Registration cancelled.' }
}
