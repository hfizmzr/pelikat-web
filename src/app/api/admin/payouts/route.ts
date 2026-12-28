import { NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { supabaseAdmin } from '@/lib/supabase/service-role'
import { rowsToCsv } from '@/lib/utils'
import { isValidUuid, requireAdmin } from '@/lib/admin/commissions'
import { fetchDjangoApi } from '@/lib/django'
import { logAudit } from '@/lib/audit'
import { malaysiaToday } from '@/lib/event-dates'

const VALID_STATUSES = new Set(['ready', 'processing', 'disbursed', 'failed'])

type BatchRow = {
  id: string
  organizer_id: string
  scope_type: 'event_registration' | 'merch_deadline' | 'photo_sales' | 'combined'
  event_id: string | null
  period_closed_at: string
  gross_total: number | string
  fee_total: number | string
  net_payout: number | string
  status: 'ready' | 'processing' | 'disbursed' | 'failed'
  disbursed_at: string | null
  disbursed_by: string | null
  transfer_reference: string | null
  notes: string | null
  created_at: string
  organizers: Record<string, unknown> | Record<string, unknown>[] | null
  events: { id: string; name: string } | { id: string; name: string }[] | null
  payout_items: { id: string }[] | null
}

function firstRel<T>(value: T | T[] | null | undefined): T | null {
  if (!value) return null
  return Array.isArray(value) ? value[0] ?? null : value
}

function serializeBatch(row: BatchRow) {
  const org = firstRel(row.organizers)
  const ev = firstRel(row.events)
  return {
    id: row.id,
    organizerId: row.organizer_id,
    organizerName: typeof org?.name === 'string' ? org.name : 'Unknown organizer',
    organizerEmail: typeof org?.contact_email === 'string' ? org.contact_email : null,
    bankName: typeof org?.bank_name === 'string' ? org.bank_name : null,
    bankAccountHolder:
      typeof org?.bank_account_holder === 'string' ? org.bank_account_holder : null,
    scopeType: row.scope_type,
    eventId: row.event_id,
    eventName: ev?.name ?? null,
    periodClosedAt: row.period_closed_at,
    grossTotal: Number(row.gross_total ?? 0),
    feeTotal: Number(row.fee_total ?? 0),
    netPayout: Number(row.net_payout ?? 0),
    status: row.status,
    disbursedAt: row.disbursed_at,
    disbursedBy: row.disbursed_by,
    transferReference: row.transfer_reference,
    notes: row.notes,
    createdAt: row.created_at,
    itemCount: Array.isArray(row.payout_items) ? row.payout_items.length : 0,
  }
}

async function fetchBatches(options: { status?: string | null; batchIds?: string[] }) {
  const PAGE_SIZE = 1000
  const allRows: BatchRow[] = []
  let lastCursor: { created_at: string; id: string } | null = null
  for (;;) {
    let query = supabaseAdmin
      .from('payout_batches')
      .select(`
        id,
        organizer_id,
        scope_type,
        event_id,
        period_closed_at,
        gross_total,
        fee_total,
        net_payout,
        status,
        disbursed_at,
        disbursed_by,
        transfer_reference,
        notes,
        created_at,
        organizers:organizer_id (*),
        events:event_id (id, name),
        payout_items (id)
      `)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(PAGE_SIZE)

    if (options.status && options.status !== 'all') {
      query = query.eq('status', options.status)
    }
    if (options.batchIds && options.batchIds.length > 0) {
      query = query.in('id', options.batchIds)
    }
    if (lastCursor) {
      query = query.or(
        `created_at.lt.${lastCursor.created_at},and(created_at.eq.${lastCursor.created_at},id.lt.${lastCursor.id})`
      )
    }

    const { data, error } = await query
    if (error) {
      return { data: null, error }
    }
    const page = (data ?? []) as unknown as BatchRow[]
    allRows.push(...page)
    if (page.length < PAGE_SIZE) break
    const tail = page[page.length - 1]
    lastCursor = { created_at: tail.created_at, id: tail.id }
  }

  return { data: allRows, error: null }
}

async function decryptBankAccountsForExport(rows: BatchRow[]): Promise<Map<string, string>> {
  const uniqueItems = new Map<string, string>()
  for (const row of rows) {
    const org = firstRel(row.organizers)
    const encrypted = org?.bank_account_no_encrypted
    if (typeof encrypted === 'string' && encrypted.trim() && !uniqueItems.has(row.organizer_id)) {
      uniqueItems.set(row.organizer_id, encrypted)
    }
  }

  const decrypted = new Map<string, string>()
  if (uniqueItems.size === 0) return decrypted

  const items = Array.from(uniqueItems, ([organizer_id, bank_account_no_encrypted]) => ({
    organizer_id,
    bank_account_no_encrypted,
  }))
  const DECRYPT_BATCH_SIZE = 1000
  for (let i = 0; i < items.length; i += DECRYPT_BATCH_SIZE) {
    const res = (await fetchDjangoApi('/ai/documents/decrypt-bank', {
      method: 'POST',
      body: JSON.stringify({ items: items.slice(i, i + DECRYPT_BATCH_SIZE) }),
    })) as { results?: Array<{ organizer_id?: unknown; account_number?: unknown; error?: unknown }> }

    for (const item of res?.results ?? []) {
      if (
        typeof item?.organizer_id === 'string' &&
        typeof item?.account_number === 'string' &&
        !item.error
      ) {
        decrypted.set(item.organizer_id, item.account_number)
      }
    }
  }
  return decrypted
}

function formatCsvBankAccount(accountNumber: string | undefined): string {
  if (!accountNumber || !/^[0-9]{6,25}$/.test(accountNumber)) return ''
  // Leading apostrophe keeps leading zeros and long digit strings as text in Excel
  // without triggering rowsToCsv's formula-prefix escaping.
  return `'${accountNumber}`
}

async function buildPayoutCsvResponse(
  rows: BatchRow[],
  supabase: SupabaseClient,
  auditMeta: { status: string; exportSource: 'get_csv' | 'post_export_csv' }
) {
  let accountMap: Map<string, string>
  try {
    accountMap = await decryptBankAccountsForExport(rows)
  } catch {
    return NextResponse.json(
      { success: false, error: 'Failed to decrypt bank account numbers for CSV export' },
      { status: 502 }
    )
  }

  const { error: auditError } = await logAudit(supabase, 'payout_csv_exported', undefined, {
    status: auditMeta.status,
    export_source: auditMeta.exportSource,
    batch_count: rows.length,
    batch_ids: rows.map((row) => row.id),
    decrypted_count: accountMap.size,
  })
  if (auditError) {
    return NextResponse.json(
      { success: false, error: 'Failed to record payout export audit log' },
      { status: 500 }
    )
  }

  const headers = [
    'Batch ID',
    'Organizer',
    'Contact Email',
    'Bank Name',
    'Bank Account Holder',
    'Bank Account Number',
    'Scope',
    'Event',
    'Period Closed At',
    'Gross Total (RM)',
    'Fee Total (RM)',
    'Net Payout (RM)',
    'Status',
    'Transfer Reference',
  ]
  const dataRows = rows.map((row) => {
    const batch = serializeBatch(row)
    return [
      batch.id,
      batch.organizerName,
      batch.organizerEmail ?? '',
      batch.bankName ?? '',
      batch.bankAccountHolder ?? '',
      formatCsvBankAccount(accountMap.get(batch.organizerId)),
      batch.scopeType,
      batch.eventName ?? batch.eventId ?? '',
      batch.periodClosedAt,
      Number(batch.grossTotal.toFixed(2)),
      Number(batch.feeTotal.toFixed(2)),
      Number(batch.netPayout.toFixed(2)),
      batch.status,
      batch.transferReference ?? '',
    ]
  })
  const csv = rowsToCsv(headers, dataRows)
  const dateTag = malaysiaToday()
  return new Response(csv, {
    status: 200,
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="pelikat-payouts-${dateTag}.csv"`,
      'Cache-Control': 'no-store',
    },
  })
}

export async function GET(request: Request) {
  const gate = await requireAdmin()
  if (gate.error) return gate.error

  const { searchParams } = new URL(request.url)
  const format = searchParams.get('format')
  const rawStatus = searchParams.get('status')
  const status = rawStatus ?? (format === 'csv' ? 'ready' : 'all')

  if (status !== 'all' && !VALID_STATUSES.has(status)) {
    return NextResponse.json({ success: false, error: 'Invalid payout status filter' }, { status: 400 })
  }

  const { data, error } = await fetchBatches({ status })
  if (error) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 })
  }

  const rows = (data ?? []) as unknown as BatchRow[]
  if (format === 'csv') {
    return buildPayoutCsvResponse(rows, gate.supabase, { status, exportSource: 'get_csv' })
  }

  return NextResponse.json({
    success: true,
    batches: rows.map(serializeBatch),
  })
}

export async function POST(request: Request) {
  const gate = await requireAdmin()
  if (gate.error) return gate.error

  const body = await request.json().catch(() => ({}))
  const action = typeof body?.action === 'string' ? body.action : 'generate'

  if (action === 'export_csv') {
    const status = typeof body?.status === 'string' ? body.status : 'ready'
    if (status !== 'all' && !VALID_STATUSES.has(status)) {
      return NextResponse.json({ success: false, error: 'Invalid payout status filter' }, { status: 400 })
    }
    const rawIds = Array.isArray(body?.batchIds) ? body.batchIds : undefined
    if (rawIds && !rawIds.every((id: unknown) => isValidUuid(id))) {
      return NextResponse.json({ success: false, error: 'Invalid batchIds' }, { status: 400 })
    }
    const { data, error } = await fetchBatches({ status, batchIds: rawIds })
    if (error) {
      return NextResponse.json({ success: false, error: error.message }, { status: 500 })
    }
    return buildPayoutCsvResponse((data ?? []) as unknown as BatchRow[], gate.supabase, {
      status,
      exportSource: 'post_export_csv',
    })
  }

  if (action !== 'generate') {
    return NextResponse.json(
      { success: false, error: "action must be 'generate' or 'export_csv'" },
      { status: 400 }
    )
  }

  const { data: created, error: rpcError } = await supabaseAdmin.rpc('generate_ready_payouts')
  if (rpcError) {
    return NextResponse.json({ success: false, error: rpcError.message }, { status: 500 })
  }

  const createdRows = Array.isArray(created) ? created : created ? [created] : []
  const createdIds = createdRows.map((b: { id: string }) => b.id).filter(Boolean)

  if (createdIds.length === 0) {
    return NextResponse.json({ success: true, createdCount: 0, batches: [] })
  }

  const { data: hydrated, error: hydrateError } = await fetchBatches({ batchIds: createdIds })
  if (hydrateError) {
    return NextResponse.json({
      success: true,
      createdCount: createdIds.length,
      batches: [],
      hydrateWarning: hydrateError.message,
    })
  }

  return NextResponse.json({
    success: true,
    createdCount: createdIds.length,
    batches: ((hydrated ?? []) as unknown as BatchRow[]).map(serializeBatch),
  })
}
