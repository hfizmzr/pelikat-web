import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase/service-role'
import { formatMYR, requireAdmin } from '@/lib/admin/commissions'

type PaymentRow = {
  id: string
  order_type: 'registration' | 'merch' | 'merch_checkout' | 'photo_unlock' | 'organizer_subscription'
  organizer_id: string | null
  provider_request_id: string | null
  payment_rail: string | null
  refunded_amount: number | string | null
  refund_blocked_reason: string | null
  amount: number | string
  gross_amount: number | string | null
  fee_pct_applied: number | string | null
  platform_fee_amount: number | string | null
  net_organizer_amount: number | string | null
  settlement_status: 'unsettled' | 'queued' | 'disbursed' | 'not_applicable'
  status: string
  created_at: string
  organizers: { id: string; name: string } | { id: string; name: string }[] | null
  registrations:
    | {
        id: string
        bib_number: string | null
        events: { id: string; name: string } | { id: string; name: string }[] | null
      }
    | {
        id: string
        bib_number: string | null
        events: { id: string; name: string } | { id: string; name: string }[] | null
      }[]
    | null
  merch_orders: { id: string; order_number: string | null } | { id: string; order_number: string | null }[] | null
}

function firstRel<T>(value: T | T[] | null | undefined): T | null {
  if (!value) return null
  return Array.isArray(value) ? value[0] ?? null : value
}

export async function GET() {
  const gate = await requireAdmin()
  if (gate.error) return gate.error

  const PAGE_SIZE = 1000

  async function fetchAllPages<T extends { id: string }>(
    buildQuery: (lastId: string | null) => PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>
  ): Promise<{ data: T[]; error: { message: string } | null }> {
    const rows: T[] = []
    let lastId: string | null = null
    for (;;) {
      const { data, error } = await buildQuery(lastId)
      if (error) return { data: [], error }
      const page = (data ?? []) as T[]
      rows.push(...page)
      if (page.length < PAGE_SIZE) break
      lastId = page[page.length - 1].id
    }
    return { data: rows, error: null }
  }

  const [
    { data: payments, error: paymentsError },
    { data: allPayments, error: allPaymentsError },
    { count: pendingCount, error: pendingError },
    { data: batches, error: batchesError },
  ] = await Promise.all([
    supabaseAdmin
      .from('payments')
      .select(`
        id,
        order_type,
        organizer_id,
        provider_request_id,
        payment_rail,
        refunded_amount,
        refund_blocked_reason,
        amount,
        gross_amount,
        fee_pct_applied,
        platform_fee_amount,
        net_organizer_amount,
        settlement_status,
        status,
        created_at,
        organizers:organizer_id (id, name),
        registrations:registration_id (id, bib_number, events:event_id (id, name)),
        merch_orders:merch_order_id (id, order_number)
      `)
      .in('status', ['completed', 'partially_refunded', 'refunded'])
      .order('created_at', { ascending: false })
      .limit(100),
    fetchAllPages<
      PaymentRow & { refunded_amount?: number | string | null; parent_payment_id?: string | null }
    >((lastId) => {
      let q = supabaseAdmin
        .from('payments')
        .select('id, order_type, parent_payment_id, amount, gross_amount, platform_fee_amount, net_organizer_amount, refunded_amount, settlement_status, status')
        .in('status', ['completed', 'partially_refunded'])
        .order('id', { ascending: true })
        .limit(PAGE_SIZE)
      if (lastId) q = q.gt('id', lastId)
      return q
    }),
    supabaseAdmin
      .from('payments')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'pending'),
    fetchAllPages<{ id: string; status: string; net_payout: number | string | null }>((lastId) => {
      let q = supabaseAdmin
        .from('payout_batches')
        .select('id, status, net_payout')
        .order('id', { ascending: true })
        .limit(PAGE_SIZE)
      if (lastId) q = q.gt('id', lastId)
      return q
    }),
  ])

  if (paymentsError || allPaymentsError || pendingError || batchesError) {
    return NextResponse.json(
      {
        success: false,
        error:
          paymentsError?.message ||
          allPaymentsError?.message ||
          pendingError?.message ||
          batchesError?.message ||
          'Failed to load billing summary',
      },
      { status: 500 }
    )
  }

  let rawGrossVolume = 0
  let rawCommissionEarned = 0
  let rawPendingPayoutsPayable = 0
  let rawDisbursedPayouts = 0

  const parentsWithChildren = new Set<string>()
  for (const row of allPayments) {
    if (row.parent_payment_id) parentsWithChildren.add(row.parent_payment_id)
  }

  for (const row of allPayments) {
    if (row.order_type === 'merch_checkout' && parentsWithChildren.has(row.id)) {
      continue
    }
    const gross = Number(row.gross_amount ?? row.amount ?? 0)
    const feeAmount = Number(row.platform_fee_amount ?? 0)
    const netAmount = Number(row.net_organizer_amount ?? Math.max(gross - feeAmount, 0))
    const refunded = row.status === 'partially_refunded' ? Number(row.refunded_amount ?? 0) : 0
    const retainedGross = row.status === 'partially_refunded' ? Math.max(gross - refunded, 0) : gross
    const ratio = row.status === 'partially_refunded' && gross > 0 ? retainedGross / gross : 1
    const retainedFee = row.status === 'partially_refunded' ? Number((feeAmount * ratio).toFixed(2)) : feeAmount
    const retainedNet = row.status === 'partially_refunded' ? Math.max(retainedGross - retainedFee, 0) : netAmount

    rawGrossVolume += retainedGross
    rawCommissionEarned += retainedFee
    if (
      row.order_type !== 'merch_checkout' &&
      row.status === 'completed' &&
      (row.settlement_status === 'unsettled' || row.settlement_status === 'queued')
    ) {
      rawPendingPayoutsPayable += retainedNet
    }
  }

  rawDisbursedPayouts = batches
    .filter((b) => b.status === 'disbursed')
    .reduce((sum, b) => sum + Number(b.net_payout ?? 0), 0)

  const ledger = ((payments ?? []) as unknown as PaymentRow[])
    .filter((row) => !(row.order_type === 'merch_checkout' && parentsWithChildren.has(row.id)))
    .map((row) => {
    const gross = Number(row.gross_amount ?? row.amount ?? 0)
    const feePct = Number(row.fee_pct_applied ?? 0)
    const feeAmount = Number(row.platform_fee_amount ?? 0)
    const netAmount = Number(row.net_organizer_amount ?? Math.max(gross - feeAmount, 0))
    const org = firstRel(row.organizers)
    const reg = firstRel(row.registrations)
    const regEvent = firstRel(reg?.events)
    const merch = firstRel(row.merch_orders)

    let description = 'Platform payment'
    if (row.order_type === 'registration') {
      const eventLabel = regEvent?.name || 'Event Registration'
      description = reg?.bib_number ? `${eventLabel} (BIB #${reg.bib_number})` : eventLabel
    } else if (row.order_type === 'merch') {
      description = merch?.order_number ? `Merch Order ${merch.order_number}` : 'Merch Order'
    } else if (row.order_type === 'organizer_subscription') {
      description = 'Organizer Subscription (Historical)'
    } else if (row.order_type === 'photo_unlock') {
      // Track 5: Pelikat-pool sales carry no organizer (100% platform revenue).
      description = row.organizer_id ? 'HD photo sale' : 'HD photo sale (Pelikat photos)'
    }

    return {
      id: row.id,
      orderType: row.order_type,
      organizerId: row.organizer_id,
      organizerName: org?.name || 'Platform',
      description,
      grossAmount: Number(gross.toFixed(2)),
      feePctApplied: Number(feePct.toFixed(2)),
      platformFeeAmount: Number(feeAmount.toFixed(2)),
      netOrganizerAmount: Number(netAmount.toFixed(2)),
      settlementStatus: row.settlement_status,
      paymentStatus: row.status,
      providerRequestId: row.provider_request_id,
      paymentRail: row.payment_rail,
      refundedAmount: Number(row.refunded_amount ?? 0),
      refundBlockedReason: row.refund_blocked_reason,
      createdAt: row.created_at,
    }
  })

  const readyBatchCount = (batches ?? []).filter((b) => b.status === 'ready').length

  return NextResponse.json({
    success: true,
    summary: {
      grossVolume: formatMYR(rawGrossVolume),
      rawGrossVolume: Number(rawGrossVolume.toFixed(2)),
      commissionEarned: formatMYR(rawCommissionEarned),
      rawCommissionEarned: Number(rawCommissionEarned.toFixed(2)),
      pendingPayoutsPayable: formatMYR(rawPendingPayoutsPayable),
      rawPendingPayoutsPayable: Number(rawPendingPayoutsPayable.toFixed(2)),
      disbursedPayouts: formatMYR(rawDisbursedPayouts),
      rawDisbursedPayouts: Number(rawDisbursedPayouts.toFixed(2)),
      pendingCount: pendingCount ?? 0,
      readyBatchCount,
    },
    ledger: ledger.slice(0, 50),
  })
}
