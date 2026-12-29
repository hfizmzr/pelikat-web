'use server'

import { revalidatePath } from 'next/cache'
import { requireAuth } from '@/lib/auth/requireUser'
import { DjangoApiError, fetchDjangoApi } from '@/lib/django'
import { MAX_SINGLE_SELECTION, type PhotoSeller, type PricingPayload } from '@/lib/photos'

// Track 5 (migration 100): HD photo pricing, runner checkout and credits.
// Every rule is enforced again in the RPCs; these actions only route.

export type PhotoActionResult<T = undefined> =
  | { ok: true; data: T }
  | { ok: false; error: string }

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function isSeller(value: unknown): value is PhotoSeller {
  return value === 'organizer' || value === 'pelikat'
}

function validIds(ids: string[]): boolean {
  return Array.isArray(ids) && ids.every((id) => typeof id === 'string' && UUID_RE.test(id))
}

function revalidateGallery(eventId: string) {
  revalidatePath(`/runner/events/${eventId}/gallery`)
  revalidatePath('/runner/photos')
}

// ── Pricing (organizer pool: owner or admin; Pelikat pool: admin) ────────────

export async function savePhotoPricing(
  eventId: string,
  seller: PhotoSeller,
  payload: PricingPayload
): Promise<PhotoActionResult> {
  if (!UUID_RE.test(eventId) || !isSeller(seller)) return { ok: false, error: 'Invalid request.' }
  const { supabase } = await requireAuth()

  const { error } = await supabase.rpc('photo_save_pricing', {
    p_event_id: eventId,
    p_seller: seller,
    p_single_price: payload.single_price,
    p_bundles: payload.bundles,
  })
  if (error) return { ok: false, error: error.message }

  revalidatePath(`/organizer/events/${eventId}/photos`)
  revalidatePath(`/admin/events/${eventId}/photos`)
  revalidateGallery(eventId)
  return { ok: true, data: undefined }
}

// ── Runner checkout ──────────────────────────────────────────────────────────

// HitPay must return to the public app (never localhost), as in the other
// HitPay funnels.
function hitpayRedirectUrl(path: string): string {
  const appUrl =
    process.env.NEXT_PUBLIC_TUNNEL_URL || process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000'
  return `${appUrl}${path}`
}

function checkoutError(e: unknown): string {
  if (e instanceof DjangoApiError && e.status === 409) {
    return 'Your previous payment attempt is still being set up. Try again in a few seconds.'
  }
  if (e instanceof DjangoApiError && e.status === 422) {
    return 'This checkout has expired. Please start again.'
  }
  return 'Could not start the payment. Please try again or contact support.'
}

export type PhotoCheckoutInput = {
  eventId: string
  seller: PhotoSeller
  /** null = single photos */
  bundleId: string | null
  photoIds: string[]
}

/**
 * Creates the pending purchase (photo_create_purchase snapshots the price
 * and cancels an earlier pending purchase in the same pool), then the
 * HitPay payment request through Django, which re-reads the amount.
 */
export async function createPhotoCheckout(
  input: PhotoCheckoutInput
): Promise<PhotoActionResult<{ purchaseId: string; checkoutUrl: string }>> {
  if (
    !UUID_RE.test(input.eventId) ||
    !isSeller(input.seller) ||
    (input.bundleId !== null && !UUID_RE.test(input.bundleId)) ||
    !validIds(input.photoIds) ||
    input.photoIds.length > Math.max(MAX_SINGLE_SELECTION, 50)
  ) {
    return { ok: false, error: 'Invalid selection.' }
  }
  const { supabase, user } = await requireAuth()

  const { data, error } = await supabase.rpc('photo_create_purchase', {
    p_event_id: input.eventId,
    p_seller: input.seller,
    p_bundle_id: input.bundleId,
    p_photo_ids: input.photoIds,
  })
  if (error) return { ok: false, error: error.message }
  const purchase = (data as { id: string; purchase_number: string; amount: number }[] | null)?.[0]
  if (!purchase) return { ok: false, error: 'Could not create your purchase.' }

  const checkoutUrl = await startPurchasePayment(supabase, user, input.eventId, purchase)
  revalidateGallery(input.eventId)
  if (!checkoutUrl.ok) return checkoutUrl
  return { ok: true, data: { purchaseId: purchase.id, checkoutUrl: checkoutUrl.data } }
}

async function startPurchasePayment(
  supabase: Awaited<ReturnType<typeof requireAuth>>['supabase'],
  user: { id: string; email?: string },
  eventId: string,
  purchase: { id: string; purchase_number: string; amount: number }
): Promise<PhotoActionResult<string>> {
  const { data: profile } = await supabase
    .from('runner_profiles')
    .select('id, full_name')
    .eq('user_id', user.id)
    .single()
  try {
    const result: { checkout_url: string } = await fetchDjangoApi('/payments/create', {
      method: 'POST',
      body: JSON.stringify({
        order_type: 'photo_unlock',
        photo_purchase_id: purchase.id,
        runner_id: profile?.id,
        amount: Number(purchase.amount),
        purpose: `Pelikat HD photos ${purchase.purchase_number}`,
        email: user.email,
        name: profile?.full_name || user.email || 'Pelikat runner',
        redirect_url: hitpayRedirectUrl(`/runner/events/${eventId}/gallery?purchase=${purchase.id}`),
      }),
    })
    return { ok: true, data: result.checkout_url }
  } catch (e) {
    console.error('photo HitPay checkout failed:', e)
    return { ok: false, error: checkoutError(e) }
  }
}

/** Pay a pending purchase again (the claim slot reuses its HitPay request). */
export async function resumePhotoCheckout(
  purchaseId: string
): Promise<PhotoActionResult<{ checkoutUrl: string }>> {
  if (!UUID_RE.test(purchaseId)) return { ok: false, error: 'Invalid purchase.' }
  const { supabase, user } = await requireAuth()
  const { data } = await supabase
    .from('photo_purchases')
    .select('id, event_id, purchase_number, amount, status')
    .eq('id', purchaseId)
    .maybeSingle()
  const purchase = data as
    | { id: string; event_id: string; purchase_number: string; amount: number; status: string }
    | null
  if (!purchase || purchase.status !== 'pending') {
    return { ok: false, error: 'This purchase is no longer awaiting payment.' }
  }
  const url = await startPurchasePayment(supabase, user, purchase.event_id, purchase)
  return url.ok ? { ok: true, data: { checkoutUrl: url.data } } : url
}

export async function cancelPhotoPurchase(purchaseId: string, eventId: string): Promise<PhotoActionResult> {
  if (!UUID_RE.test(purchaseId) || !UUID_RE.test(eventId)) return { ok: false, error: 'Invalid purchase.' }
  const { supabase } = await requireAuth()
  const { data, error } = await supabase.rpc('photo_cancel_purchase', { p_purchase_id: purchaseId })
  if (error) return { ok: false, error: error.message }
  if (!data) return { ok: false, error: 'This purchase can no longer be cancelled.' }

  // Best-effort void any pending HitPay payment request so the old link closes.
  try {
    await fetchDjangoApi('/payments/cancel', {
      method: 'POST',
      body: JSON.stringify({ order_type: 'photo_unlock', target_id: purchaseId }),
    })
  } catch (err) {
    console.warn('Could not cancel HitPay PR for photo purchase', purchaseId, err)
  }

  revalidateGallery(eventId)
  return { ok: true, data: undefined }
}

export type PhotoPurchaseStatus = 'pending' | 'paid' | 'cancelled' | 'unknown'

/**
 * Status after HitPay redirects back. Asking Django also finalizes a
 * completed payment whose webhook hasn't arrived yet.
 */
export async function getPhotoPurchaseStatus(purchaseId: string): Promise<PhotoPurchaseStatus> {
  if (!UUID_RE.test(purchaseId)) return 'unknown'
  const { supabase } = await requireAuth()

  const read = async () => {
    const { data, error } = await supabase
      .from('photo_purchases')
      .select('status')
      .eq('id', purchaseId)
      .maybeSingle()
    if (error) throw new Error(error.message)
    return (data as { status: PhotoPurchaseStatus } | null)?.status ?? null
  }

  const status = await read()
  if (status !== 'pending' && status !== 'cancelled') return status ?? 'unknown'
  try {
    await fetchDjangoApi(`/payments/status?reference_number=${encodeURIComponent(purchaseId)}`)
  } catch (err) {
    // If the purchase was cancelled locally (e.g., replaced by a newer checkout)
    // and reconciliation failed for any reason other than a confirmed 404, keep
    // polling as 'pending' so we never report an unverified non-charge.
    if (status === 'cancelled' && !(err instanceof DjangoApiError && err.status === 404)) {
      return 'pending'
    }
    return status
  }
  return (await read()) ?? 'unknown'
}

export async function redeemPhotoCredits(
  purchaseId: string,
  eventId: string,
  photoIds: string[]
): Promise<PhotoActionResult<{ remaining: number }>> {
  if (!UUID_RE.test(purchaseId) || !UUID_RE.test(eventId) || !validIds(photoIds) || photoIds.length === 0) {
    return { ok: false, error: 'Invalid selection.' }
  }
  const { supabase } = await requireAuth()
  const { data, error } = await supabase.rpc('photo_redeem_credits', {
    p_purchase_id: purchaseId,
    p_photo_ids: photoIds,
  })
  if (error) return { ok: false, error: error.message }
  revalidateGallery(eventId)
  return { ok: true, data: { remaining: Number(data ?? 0) } }
}
