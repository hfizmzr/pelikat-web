import { NextResponse } from 'next/server'
import { requireAuth } from '@/lib/auth/requireUser'
import { getUserRole } from '@/lib/auth/requireRole'
import { supabaseAdmin } from '@/lib/supabase/service-role'
import { DjangoApiError, fetchDjangoApi } from '@/lib/django'

// Refunds (Admin + Organizer, full-refund-only).
// - Admins may refund any unsettled payment (including merch_checkout parents
//   and Pelikat-pool photo_unlock rows where organizer_id IS NULL).
// - Organizers may refund only their own unsettled payments (explicit
//   organizer_id check before anything reaches Django).
// - Runners are rejected with 403. (Runner self-cancellation of paid
//   registrations goes through the cancelRunnerRegistration() server action.)

export async function POST(request: Request) {
  const { user } = await requireAuth()

  const isAdmin = getUserRole(user) === 'admin'
  const organizerId = user?.app_metadata?.organizer_id as string | undefined
  if (!isAdmin && !organizerId) {
    return NextResponse.json(
      { error: 'Only admins or organizers can request refunds' },
      { status: 403 }
    )
  }

  const input = await request.json().catch(() => null)
  if (!input?.provider_request_id || typeof input.provider_request_id !== 'string') {
    return NextResponse.json(
      { error: 'provider_request_id is required' },
      { status: 400 }
    )
  }

  const amount = input.amount
  if (
    amount !== undefined &&
    (!Number.isFinite(Number(amount)) || Number(amount) <= 0)
  ) {
    return NextResponse.json(
      { error: 'Refund amount must be a positive number' },
      { status: 400 }
    )
  }

  const { data: payment } = await supabaseAdmin
    .from('payments')
    .select('id, organizer_id, order_type, amount, refunded_amount, status, settlement_status, payment_rail')
    .eq('provider_request_id', input.provider_request_id)
    .maybeSingle()

  if (!payment) {
    return NextResponse.json(
      { error: isAdmin ? 'Payment not found' : 'Payment not found for this organizer' },
      { status: isAdmin ? 404 : 403 }
    )
  }

  if (!isAdmin && payment.organizer_id !== organizerId) {
    return NextResponse.json(
      { error: 'Payment not found for this organizer' },
      { status: 403 }
    )
  }

  if (payment.settlement_status === 'queued' || payment.settlement_status === 'disbursed') {
    return NextResponse.json(
      { error: 'Cannot refund a payment that is already queued or disbursed in a payout batch' },
      { status: 409 }
    )
  }

  if (payment.order_type === 'merch_checkout') {
    const { data: children } = await supabaseAdmin
      .from('payments')
      .select('id, status, settlement_status')
      .eq('parent_payment_id', payment.id)

    const settledChild = (children ?? []).find(
      (c) => c.settlement_status === 'queued' || c.settlement_status === 'disbursed'
    )
    if (settledChild) {
      return NextResponse.json(
        { error: 'Cannot refund a checkout with an order already queued or disbursed in a payout batch' },
        { status: 409 }
      )
    }
    const refundedChild = (children ?? []).find(
      (c) => c.status === 'refunded' || c.status === 'partially_refunded'
    )
    if (refundedChild) {
      return NextResponse.json(
        { error: 'Cannot refund the whole checkout after an individual order has already been refunded' },
        { status: 409 }
      )
    }
  }

  // Decision 3.A: full refunds only across all order types.
  if (amount !== undefined) {
    const remaining = Number(payment.amount ?? 0) - Number(payment.refunded_amount ?? 0)
    if (Math.abs(Number(amount) - remaining) > 0.01) {
      return NextResponse.json(
        { error: 'Only full refunds are supported.' },
        { status: 409 }
      )
    }
  }

  try {
    const data = await fetchDjangoApi('/payments/refund', {
      method: 'POST',
      body: JSON.stringify({
        provider_request_id: input.provider_request_id,
        actor_id: user.id,
      }),
    })
    return NextResponse.json(data)
  } catch (e) {
    if (e instanceof DjangoApiError && e.status >= 400) {
      const payload =
        e.body && typeof e.body === 'object'
          ? e.body
          : { error: e.message || 'Refund failed' }
      return NextResponse.json(payload, { status: e.status })
    }
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Payment service unavailable' },
      { status: 502 }
    )
  }
}
