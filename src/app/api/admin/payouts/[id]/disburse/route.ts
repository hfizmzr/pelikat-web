import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase/service-role'
import { logAudit } from '@/lib/audit'
import { formatMYR, isValidUuid, requireAdmin } from '@/lib/admin/commissions'

const RESEND_API_URL = 'https://api.resend.com/emails'

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

async function sendPayoutStatementEmail(params: {
  to: string | null
  organizerName: string
  batchId: string
  scopeType: string
  grossTotal: number
  feeTotal: number
  netPayout: number
  transferReference: string
  notes: string | null
}): Promise<'sent' | 'skipped' | 'failed'> {
  const resendKey = process.env.RESEND_API_KEY
  if (!resendKey || process.env.EMAILS_DISABLED === 'true' || !params.to) {
    return 'skipped'
  }

  const from = `Pelikat <${process.env.FROM_EMAIL || 'notifications@pelikat.com'}>`
  const subject = `Pelikat Payout Statement — ${formatMYR(params.netPayout)} (${params.transferReference})`
  const html = `
    <h2>Payout Disbursed</h2>
    <p>Hi ${escapeHtml(params.organizerName)},</p>
    <p>Your post-close settlement batch has been disbursed.</p>
    <hr />
    <p><strong>Batch ID:</strong> ${escapeHtml(params.batchId)}</p>
    <p><strong>Scope:</strong> ${escapeHtml(params.scopeType)}</p>
    <p><strong>Gross Collected:</strong> ${escapeHtml(formatMYR(params.grossTotal))}</p>
    <p><strong>Pelikat Commission:</strong> -${escapeHtml(formatMYR(params.feeTotal))}</p>
    <p><strong>Net Payout:</strong> ${escapeHtml(formatMYR(params.netPayout))}</p>
    <p><strong>Transfer Reference:</strong> ${escapeHtml(params.transferReference)}</p>
    ${params.notes ? `<p><strong>Notes:</strong> ${escapeHtml(params.notes)}</p>` : ''}
  `

  try {
    const res = await fetch(RESEND_API_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${resendKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ from, to: params.to, subject, html }),
    })
    return res.ok ? 'sent' : 'failed'
  } catch {
    return 'failed'
  }
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const gate = await requireAdmin()
  if (gate.error) return gate.error

  const { id } = await context.params
  if (!isValidUuid(id)) {
    return NextResponse.json({ success: false, error: 'Invalid payout batch id' }, { status: 400 })
  }

  const body = await request.json().catch(() => null)
  const transferReference =
    typeof body?.transferReference === 'string' ? body.transferReference.trim() : ''
  const notes = typeof body?.notes === 'string' && body.notes.trim() ? body.notes.trim() : null

  if (!transferReference) {
    return NextResponse.json(
      { success: false, error: 'transferReference is required' },
      { status: 400 }
    )
  }

  const { data: rpcData, error: rpcError } = await supabaseAdmin.rpc('disburse_payout_batch', {
    p_batch_id: id,
    p_transfer_ref: transferReference,
    p_notes: notes,
    p_disbursed_by: gate.user.id,
  })

  if (rpcError) {
    const msg = rpcError.message || 'Failed to disburse payout batch'
    const status = /not found/i.test(msg)
      ? 404
      : /already|cannot be disbursed|required/i.test(msg)
        ? 409
        : 500
    return NextResponse.json({ success: false, error: msg }, { status })
  }

  const batch = (Array.isArray(rpcData) ? rpcData[0] : rpcData) as {
    id: string
    organizer_id: string
    scope_type: string
    event_id: string | null
    gross_total: number | string
    fee_total: number | string
    net_payout: number | string
    status: string
    transfer_reference: string
    notes: string | null
    disbursed_at: string | null
    disbursed_by: string | null
  } | null

  if (!batch) {
    return NextResponse.json({ success: false, error: 'Payout batch not found' }, { status: 404 })
  }

  await logAudit(gate.supabase, 'payout_batch_disbursed', batch.id, {
    organizer_id: batch.organizer_id,
    scope_type: batch.scope_type,
    event_id: batch.event_id,
    net_payout: Number(batch.net_payout),
    transfer_reference: batch.transfer_reference,
    notes: batch.notes,
  })

  const { data: org } = await supabaseAdmin
    .from('organizers')
    .select('name, contact_email')
    .eq('id', batch.organizer_id)
    .maybeSingle()

  const emailStatus = await sendPayoutStatementEmail({
    to: org?.contact_email ?? null,
    organizerName: org?.name || 'Organizer',
    batchId: batch.id,
    scopeType: batch.scope_type,
    grossTotal: Number(batch.gross_total ?? 0),
    feeTotal: Number(batch.fee_total ?? 0),
    netPayout: Number(batch.net_payout ?? 0),
    transferReference: batch.transfer_reference,
    notes: batch.notes,
  })

  return NextResponse.json({
    success: true,
    batch: {
      id: batch.id,
      status: batch.status,
      transferReference: batch.transfer_reference,
      notes: batch.notes,
      disbursedAt: batch.disbursed_at,
      disbursedBy: batch.disbursed_by,
    },
    emailStatus,
  })
}
