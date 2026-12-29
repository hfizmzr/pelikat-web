'use server'

import { revalidatePath } from 'next/cache'
import { requireAuth } from '@/lib/auth/requireUser'
import { DjangoApiError, fetchDjangoApi } from '@/lib/django'
import {
  validateShippingAddress,
  type MerchFulfillmentMethod,
  type MerchPaymentMethod,
  type MerchShippingAddress,
} from '@/lib/merch'
import type { MerchActionResult } from './actions'

// HitPay checkout must return to the public app (never localhost) — the
// same rule as the registration/subscription funnels.
function hitpayRedirectUrl(path: string): string {
  const appUrl =
    process.env.NEXT_PUBLIC_TUNNEL_URL ||
    process.env.NEXT_PUBLIC_APP_URL ||
    'http://localhost:3000'
  return `${appUrl}${path}`
}

const CHECKOUT_INITIALIZING =
  'Your previous payment attempt is still being initialized — please retry in a few seconds.'
const CHECKOUT_GENERIC_ERROR =
  'Could not start the payment. Please try again or contact support.'

function checkoutError(e: unknown): string {
  // Same error mapping as the other HitPay funnels: 409 = the earlier
  // attempt is still initializing the claim slot (a retry gets that same
  // checkout); anything else is logged server-side and mapped to a
  // detail-free retryable message.
  if (e instanceof DjangoApiError && e.status === 409) return CHECKOUT_INITIALIZING
  return CHECKOUT_GENERIC_ERROR
}

type PaymentTarget =
  | { kind: 'checkout'; id: string; number: string }
  | { kind: 'order'; id: string; number: string }

// HitPay PR creation shared by start/resume — Django is authoritative for
// the amount (it re-reads the order items and delivery fees server-side and
// ignores the caller's number), so the caller's total is only a sanity
// snapshot. 098 checkouts pay as order_type merch_checkout; pending orders
// created before 098 still pay one order at a time.
async function createMerchPaymentRequest(
  target: PaymentTarget,
  amount: number,
  user: { email?: string },
  profile: { id: string; full_name: string | null } | null
): Promise<string> {
  const body =
    target.kind === 'checkout'
      ? {
          order_type: 'merch_checkout',
          merch_checkout_id: target.id,
          purpose: `Pelikat merch checkout ${target.number}`,
          redirect_url: hitpayRedirectUrl(`/runner/merch/checkouts/${target.id}`),
        }
      : {
          order_type: 'merch',
          merch_order_id: target.id,
          purpose: `Pelikat merch order ${target.number}`,
          redirect_url: hitpayRedirectUrl(`/runner/merch/orders/${target.id}`),
        }

  const result: { checkout_url: string } = await fetchDjangoApi('/payments/create', {
    method: 'POST',
    body: JSON.stringify({
      ...body,
      runner_id: profile?.id,
      amount,
      email: user.email,
      name: profile?.full_name || user.email || 'Pelikat runner',
    }),
  })
  return result.checkout_url
}

function revalidateRunnerMerch(path?: string) {
  revalidatePath('/runner/merch')
  if (path) revalidatePath(path)
  revalidatePath('/organizer/merch')
  revalidatePath('/organizer/mobile/merch')
}

async function runnerProfile(supabase: Awaited<ReturnType<typeof requireAuth>>['supabase'], userId: string) {
  const { data } = await supabase
    .from('runner_profiles')
    .select('id, full_name')
    .eq('user_id', userId)
    .single()
  return data as { id: string; full_name: string | null } | null
}

export type StartCheckoutInput = {
  items: { variantId: string; quantity: number; fulfillment: MerchFulfillmentMethod }[]
  method: MerchPaymentMethod
  shippingAddress: MerchShippingAddress | null
}

// FR-70/71 (098): turn the marketplace cart into one pending checkout —
// one order per organizer, stock reserved for 15 min — then hand back the
// HitPay hosted-checkout URL for the single payment, created through the
// Django /payments/create funnel like the registration flow.
export async function startMerchCheckout(
  input: StartCheckoutInput
): Promise<MerchActionResult<{ checkoutId: string; checkoutUrl: string }>> {
  const { supabase, user } = await requireAuth()

  const needsAddress = input.items.some((item) => item.fulfillment === 'delivery')
  if (needsAddress) {
    const addressError = input.shippingAddress
      ? validateShippingAddress(input.shippingAddress)
      : 'Add a delivery address.'
    if (addressError) return { ok: false, error: addressError }
  }

  const { data, error } = await supabase.rpc('merch_checkout', {
    p_items: input.items.map((item) => ({
      variant_id: item.variantId,
      quantity: item.quantity,
      fulfillment: item.fulfillment,
    })),
    p_payment_method: input.method,
    p_shipping_address: needsAddress ? input.shippingAddress : null,
  })

  if (error) return { ok: false, error: error.message }

  const checkout = (data as { checkout_id: string; checkout_number: string; total_amount: number }[] | null)?.[0]
  if (!checkout) return { ok: false, error: 'Could not create your order.' }

  revalidateRunnerMerch()

  try {
    const profile = await runnerProfile(supabase, user.id)
    const checkoutUrl = await createMerchPaymentRequest(
      { kind: 'checkout', id: checkout.checkout_id, number: checkout.checkout_number },
      Number(checkout.total_amount),
      user,
      profile
    )
    return { ok: true, data: { checkoutId: checkout.checkout_id, checkoutUrl } }
  } catch (e) {
    console.error('merch HitPay checkout failed:', e)
    // merch_checkout already reserved the stock in this pending checkout —
    // carry its id so the caller routes there and resumes payment for it
    // (resumeMerchCheckout never creates a second checkout).
    return { ok: false, error: checkoutError(e), checkoutId: checkout.checkout_id }
  }
}

// Resume payment for a pending checkout (098): /payments/create reuses its
// pending HitPay PR (claim-slot reuse) — never a second checkout or PR.
export async function resumeMerchCheckout(
  checkoutId: string
): Promise<MerchActionResult<{ checkoutUrl: string }>> {
  const { supabase, user } = await requireAuth()

  const { data } = await supabase
    .from('merch_checkouts')
    .select('id, checkout_number, total_amount, status')
    .eq('id', checkoutId)
    .maybeSingle()

  const pending = data as { id: string; checkout_number: string; total_amount: number; status: string } | null
  if (!pending || pending.status !== 'pending') {
    return { ok: false, error: 'This checkout is no longer awaiting payment.' }
  }

  try {
    const profile = await runnerProfile(supabase, user.id)
    const checkoutUrl = await createMerchPaymentRequest(
      { kind: 'checkout', id: pending.id, number: pending.checkout_number },
      Number(pending.total_amount),
      user,
      profile
    )
    return { ok: true, data: { checkoutUrl } }
  } catch (e) {
    console.error('merch HitPay checkout resume failed:', e)
    return { ok: false, error: checkoutError(e) }
  }
}

// Resume payment for a pending order created before 098 (no checkout).
export async function resumeLegacyMerchOrder(
  orderId: string
): Promise<MerchActionResult<{ checkoutUrl: string }>> {
  const { supabase, user } = await requireAuth()

  const { data: order } = await supabase
    .from('merch_orders')
    .select('id, order_number, total_amount, status, checkout_id')
    .eq('id', orderId)
    .maybeSingle()

  const pending = order as
    | { id: string; order_number: string; total_amount: number; status: string; checkout_id: string | null }
    | null
  if (!pending || pending.status !== 'pending') {
    return { ok: false, error: 'This order is no longer awaiting payment.' }
  }
  if (pending.checkout_id) return resumeMerchCheckout(pending.checkout_id)

  try {
    const profile = await runnerProfile(supabase, user.id)
    const checkoutUrl = await createMerchPaymentRequest(
      { kind: 'order', id: orderId, number: pending.order_number },
      Number(pending.total_amount),
      user,
      profile
    )
    return { ok: true, data: { checkoutUrl } }
  } catch (e) {
    console.error('merch HitPay order resume failed:', e)
    return { ok: false, error: checkoutError(e) }
  }
}

// Cancel a pending checkout and every order in it (or, for orders created
// before 098, the single pending order with this id). Stock is returned.
export async function cancelMerchCheckout(id: string): Promise<MerchActionResult> {
  const { supabase } = await requireAuth()

  const { data, error } = await supabase.rpc('merch_cancel_checkout', { p_checkout_id: id })

  if (error) return { ok: false, error: error.message }
  if (!data) return { ok: false, error: 'This order can no longer be cancelled.' }

  // Best-effort void any pending HitPay payment request so the old link closes.
  try {
    await fetchDjangoApi('/payments/cancel', {
      method: 'POST',
      body: JSON.stringify({ order_type: 'merch_checkout', target_id: id }),
    })
  } catch (err) {
    console.warn('Could not cancel HitPay PR for merch checkout', id, err)
  }

  revalidateRunnerMerch()
  return { ok: true, data: undefined }
}
