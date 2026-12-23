import { createClient } from '@/lib/supabase/server'
import { ExportCsvButton } from '@/components/organizer/export-csv-button'
import { StatusTag, statusLabel, type StatusTone } from '@/components/ui/status-tag'
import type { Metadata } from 'next'

type FinancialPaymentRow = {
  id: string
  order_type: 'registration' | 'merch' | 'photo_unlock' | string
  amount: number | string | null
  gross_amount: number | string | null
  fee_pct_applied: number | string | null
  platform_fee_amount: number | string | null
  net_organizer_amount: number | string | null
  settlement_status: string | null
  status: string
  created_at: string
}

type PayoutBatchRow = {
  id: string
  scope_type: string
  event_id: string | null
  period_closed_at: string | null
  gross_total: number | string | null
  fee_total: number | string | null
  net_payout: number | string | null
  status: string
  disbursed_at: string | null
  transfer_reference: string | null
  notes: string | null
  created_at: string
  events: { name: string | null } | null
}

const STREAM_LABELS: Record<string, string> = {
  registration: 'Registrations',
  merch: 'Merchandise',
  photo_unlock: 'Photo sales',
}

const SCOPE_LABELS: Record<string, string> = {
  event_registration: 'Event registration',
  merch_deadline: 'Merch deadline',
  photo_sales: 'Photo sales',
  combined: 'Combined',
}

function batchTone(status: string): StatusTone {
  if (status === 'disbursed') return 'success'
  if (status === 'ready' || status === 'queued') return 'primary'
  if (status === 'failed') return 'destructive'
  if (status === 'processing' || status === 'unsettled') return 'warning'
  return 'neutral'
}

export const metadata: Metadata = {
  title: 'Finance - Pelikat',
  description: 'Gross earnings, Pelikat commissions, net payouts, and settlement batches',
}

export default async function OrganizerFinancialPage() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  const organizerId = user?.app_metadata?.organizer_id as string | undefined

  const PAGE_SIZE = 1000
  async function fetchAllOrgPages<T extends { created_at: string; id: string }>(
    buildQuery: (
      cursor: { created_at: string; id: string } | null
    ) => PromiseLike<{ data: unknown[] | null; error?: { message: string } | null }>
  ): Promise<{ rows: T[]; error: string | null }> {
    const rows: T[] = []
    let cursor: { created_at: string; id: string } | null = null
    for (;;) {
      const { data, error } = await buildQuery(cursor)
      if (error) {
        return { rows: [], error: error.message }
      }
      const page = Array.isArray(data) ? (data as T[]) : []
      rows.push(...page)
      if (page.length < PAGE_SIZE) break
      const tail = page[page.length - 1]
      cursor = { created_at: tail.created_at, id: tail.id }
    }
    return { rows, error: null }
  }

  const [paymentsResult, batchesResult] = organizerId
    ? await Promise.all([
        fetchAllOrgPages<FinancialPaymentRow & { refunded_amount?: number | string | null }>((cursor) => {
          let q = supabase
            .from('payments')
            .select(
              'id, order_type, amount, gross_amount, fee_pct_applied, platform_fee_amount, net_organizer_amount, refunded_amount, settlement_status, status, created_at',
            )
            .eq('organizer_id', organizerId)
            .neq('order_type', 'organizer_subscription')
            .order('created_at', { ascending: true })
            .order('id', { ascending: true })
            .limit(PAGE_SIZE)
          if (cursor) {
            q = q.or(`created_at.gt.${cursor.created_at},and(created_at.eq.${cursor.created_at},id.gt.${cursor.id})`)
          }
          return q
        }),
        fetchAllOrgPages<PayoutBatchRow>((cursor) => {
          let q = supabase
            .from('payout_batches')
            .select(
              'id, scope_type, event_id, period_closed_at, gross_total, fee_total, net_payout, status, disbursed_at, transfer_reference, notes, created_at, events(name)',
            )
            .eq('organizer_id', organizerId)
            .order('created_at', { ascending: false })
            .order('id', { ascending: false })
            .limit(PAGE_SIZE)
          if (cursor) {
            q = q.or(`created_at.lt.${cursor.created_at},and(created_at.eq.${cursor.created_at},id.lt.${cursor.id})`)
          }
          return q
        }),
      ])
    : [{ rows: [], error: null }, { rows: [], error: null }]

  const rawPayments = paymentsResult.rows
  const batches = batchesResult.rows
  const loadError = paymentsResult.error || batchesResult.error

  const completedPayments = rawPayments
    .filter(
      (p) =>
        (p.status === 'completed' || p.status === 'partially_refunded') &&
        p.settlement_status !== 'not_applicable'
    )
    .map((p) => {
      const rawGross = Number(p.gross_amount ?? p.amount ?? 0)
      const rawFee = Number(p.platform_fee_amount ?? 0)
      const refunded = p.status === 'partially_refunded' ? Number(p.refunded_amount ?? 0) : 0
      const gross = p.status === 'partially_refunded' ? Math.max(rawGross - refunded, 0) : rawGross
      const ratio = p.status === 'partially_refunded' && rawGross > 0 ? gross / rawGross : 1
      const fee = p.status === 'partially_refunded' ? Number((rawFee * ratio).toFixed(2)) : rawFee
      const net =
        p.status === 'partially_refunded'
          ? Math.max(gross - fee, 0)
          : Number(p.net_organizer_amount ?? gross - fee)
      const feePct =
        p.fee_pct_applied != null
          ? Number(p.fee_pct_applied)
          : gross > 0
            ? Number(((fee / gross) * 100).toFixed(2))
            : 0
      return {
        ...p,
        gross,
        fee,
        net,
        feePct,
      }
    })

  const pendingRevenue = rawPayments
    .filter((p) => p.status === 'pending')
    .reduce((sum, p) => sum + Number(p.gross_amount ?? p.amount ?? 0), 0)

  const totalGross = completedPayments.reduce((sum, p) => sum + p.gross, 0)
  const totalFee = completedPayments.reduce((sum, p) => sum + p.fee, 0)
  const totalNet = completedPayments.reduce((sum, p) => sum + p.net, 0)
  const weightedFeePct = totalGross > 0 ? (totalFee / totalGross) * 100 : 0

  const disbursedBatches = batches.filter((b) => b.status === 'disbursed')
  const readyBatches = batches.filter((b) => b.status === 'ready')
  const disbursedNet = disbursedBatches.reduce((sum, b) => sum + Number(b.net_payout ?? 0), 0)

  // Stream breakdown across Registrations, Merch, and Org Photos
  const streams = (['registration', 'merch', 'photo_unlock'] as const).map((type) => {
    const items = completedPayments.filter((p) => p.order_type === type)
    const gross = items.reduce((sum, p) => sum + p.gross, 0)
    const fee = items.reduce((sum, p) => sum + p.fee, 0)
    const net = items.reduce((sum, p) => sum + p.net, 0)
    const avgPct = gross > 0 ? (fee / gross) * 100 : 0
    return {
      type,
      label: STREAM_LABELS[type],
      count: items.length,
      gross,
      fee,
      net,
      avgPct,
    }
  })

  // Monthly gross breakdown (last 6 months)
  const now = new Date()
  const monthlyData = Array.from({ length: 6 }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth() - (5 - i), 1)
    const label = d.toLocaleDateString('en-MY', { month: 'short', year: '2-digit' })
    const revenue = completedPayments
      .filter((p) => {
        const pd = new Date(p.created_at)
        return pd.getMonth() === d.getMonth() && pd.getFullYear() === d.getFullYear()
      })
      .reduce((sum, p) => sum + p.gross, 0)
    return { label, revenue }
  })
  const maxMonthly = Math.max(...monthlyData.map((m) => m.revenue), 1)

  const recentPayments = [...completedPayments].reverse().slice(0, 25)

  const rm = (n: number) =>
    `RM ${n.toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

  const csvRows = [
    ...completedPayments.map((p) => [
      'Payment',
      STREAM_LABELS[p.order_type] ?? statusLabel(p.order_type),
      p.settlement_status ?? 'unsettled',
      Number(p.gross.toFixed(2)),
      Number(p.feePct.toFixed(2)),
      Number(p.fee.toFixed(2)),
      Number(p.net.toFixed(2)),
      '—',
      p.created_at.slice(0, 10),
    ]),
    ...batches.map((b) => [
      'Payout Batch',
      `${SCOPE_LABELS[b.scope_type] ?? statusLabel(b.scope_type)}${b.events?.name ? ` (${b.events.name})` : ''}`,
      b.status,
      Number(Number(b.gross_total ?? 0).toFixed(2)),
      Number(b.gross_total) > 0
        ? Number(((Number(b.fee_total ?? 0) / Number(b.gross_total)) * 100).toFixed(2))
        : 0,
      Number(Number(b.fee_total ?? 0).toFixed(2)),
      Number(Number(b.net_payout ?? 0).toFixed(2)),
      b.transfer_reference ?? '—',
      (b.disbursed_at ?? b.period_closed_at ?? b.created_at).slice(0, 10),
    ]),
  ]

  return (
    <div className="mx-auto w-full max-w-[1440px] px-4 py-8 sm:px-8">
      <div className="flex flex-col gap-6">
        {loadError && (
          <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
            Failed to load complete financial data: {loadError}
          </div>
        )}
        <div className="flex flex-col justify-between gap-4 md:flex-row md:items-end">
          <div>
            <h1 className="text-[28px] leading-9 font-medium text-foreground">Finance</h1>
            <p className="mt-1 text-[14px] text-muted-foreground">
              Gross revenue, Pelikat commission, net organizer payouts, and bank settlement status
            </p>
          </div>
          <ExportCsvButton
            filename={`financial-report-${new Date().toISOString().slice(0, 10)}.csv`}
            headers={[
              'Record Type',
              'Stream / Scope',
              'Status',
              'Gross (RM)',
              'Pelikat Commission (%)',
              'Pelikat Commission (RM)',
              'Net Organizer Payout (RM)',
              'Transfer Reference',
              'Date',
            ]}
            rows={csvRows}
          >
            Export report
          </ExportCsvButton>
        </div>

        {/* ── KPI Summary Cards ───────────────────────────────────────────── */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <div className="rounded-xl border border-border bg-card p-5">
            <p className="text-[13px] text-muted-foreground">Gross</p>
            <p className="mt-2 text-[30px] leading-none font-medium tabular-nums text-foreground">
              {rm(totalGross)}
            </p>
            <p className="mt-2 text-[13px] text-muted-foreground">
              {completedPayments.length} completed payment{completedPayments.length === 1 ? '' : 's'}
            </p>
          </div>

          <div className="rounded-xl border border-border bg-card p-5">
            <p className="text-[13px] text-muted-foreground">Pelikat Commission (RM)</p>
            <p className="mt-2 text-[30px] leading-none font-medium tabular-nums text-foreground">
              {rm(totalFee)}
            </p>
            <p className="mt-2 text-[13px] text-muted-foreground">
              {weightedFeePct.toFixed(2)}% weighted average (no tax)
            </p>
          </div>

          <div className="rounded-xl border border-border bg-card p-5">
            <p className="text-[13px] text-muted-foreground">Net Organizer Payout</p>
            <p className="mt-2 text-[30px] leading-none font-medium tabular-nums text-foreground">
              {rm(totalNet)}
            </p>
            <p className="mt-2 text-[13px] text-muted-foreground">
              {rm(pendingRevenue)} awaiting runner payment
            </p>
          </div>

          <div className="rounded-xl border border-border bg-card p-5">
            <p className="text-[13px] text-muted-foreground">Disbursed Payouts</p>
            <p className="mt-2 text-[30px] leading-none font-medium tabular-nums text-foreground">
              {rm(disbursedNet)}
            </p>
            <p className="mt-2 text-[13px] text-muted-foreground">
              {disbursedBatches.length} disbursed · {readyBatches.length} ready
            </p>
          </div>
        </div>

        {/* ── Revenue by Stream (Registrations + Merch + Photos) ──────────── */}
        <section className="overflow-hidden rounded-xl border border-border bg-card">
          <div className="flex items-baseline justify-between border-b border-border px-5 py-3">
            <h2 className="text-[16px] font-medium text-foreground">Revenue by stream</h2>
            <span className="text-[12px] text-muted-foreground">
              Commission deducted from listed price
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-border text-[12px] text-muted-foreground">
                  <th className="py-3 px-5 font-medium">Stream</th>
                  <th className="py-3 px-5 font-medium text-right">Payments</th>
                  <th className="py-3 px-5 font-medium text-right">Gross</th>
                  <th className="py-3 px-5 font-medium text-right">Pelikat Commission (%)</th>
                  <th className="py-3 px-5 font-medium text-right">Commission</th>
                  <th className="py-3 px-5 font-medium text-right">Net Organizer Payout</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border text-[13px]">
                {streams.map((s) => (
                  <tr key={s.type}>
                    <td className="py-3 px-5 font-medium text-foreground">{s.label}</td>
                    <td className="py-3 px-5 text-right tabular-nums text-muted-foreground">
                      {s.count}
                    </td>
                    <td className="py-3 px-5 text-right font-mono tabular-nums text-foreground">
                      {rm(s.gross)}
                    </td>
                    <td className="py-3 px-5 text-right font-mono tabular-nums text-muted-foreground">
                      {s.avgPct.toFixed(2)}%
                    </td>
                    <td className="py-3 px-5 text-right font-mono tabular-nums text-muted-foreground">
                      {rm(s.fee)}
                    </td>
                    <td className="py-3 px-5 text-right font-mono tabular-nums font-medium text-foreground">
                      {rm(s.net)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* ── Payout Batches & Transfer References ────────────────────────── */}
        <section className="overflow-hidden rounded-xl border border-border bg-card">
          <div className="flex items-baseline justify-between border-b border-border px-5 py-3">
            <h2 className="text-[16px] font-medium text-foreground">Payout batches</h2>
            <span className="text-[12px] text-muted-foreground">
              Post-close settlements blasted by Pelikat Admin
            </span>
          </div>
          {batches.length === 0 ? (
            <p className="px-5 py-8 text-center text-[13px] text-muted-foreground">
              No payout batches yet. Batches are generated after event registration closes or
              merch order deadlines pass.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-border text-[12px] text-muted-foreground">
                    <th className="py-3 px-5 font-medium">Scope</th>
                    <th className="py-3 px-5 font-medium text-right">Gross</th>
                    <th className="py-3 px-5 font-medium text-right">Commission</th>
                    <th className="py-3 px-5 font-medium text-right">Net Payout</th>
                    <th className="py-3 px-5 font-medium">Payout Batch Status</th>
                    <th className="py-3 px-5 font-medium">Transfer Reference</th>
                    <th className="py-3 px-5 font-medium">Date</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border text-[13px]">
                  {batches.map((b) => (
                    <tr key={b.id}>
                      <td className="py-3 px-5">
                        <div className="font-medium text-foreground">
                          {SCOPE_LABELS[b.scope_type] ?? statusLabel(b.scope_type)}
                        </div>
                        {b.events?.name && (
                          <div className="text-[12px] text-muted-foreground">{b.events.name}</div>
                        )}
                      </td>
                      <td className="py-3 px-5 text-right font-mono tabular-nums text-foreground">
                        {rm(Number(b.gross_total ?? 0))}
                      </td>
                      <td className="py-3 px-5 text-right font-mono tabular-nums text-muted-foreground">
                        {rm(Number(b.fee_total ?? 0))}
                      </td>
                      <td className="py-3 px-5 text-right font-mono tabular-nums font-medium text-foreground">
                        {rm(Number(b.net_payout ?? 0))}
                      </td>
                      <td className="py-3 px-5">
                        <StatusTag tone={batchTone(b.status)} status={b.status} />
                      </td>
                      <td className="py-3 px-5 font-mono text-[12px] text-foreground">
                        {b.transfer_reference ?? '—'}
                      </td>
                      <td className="py-3 px-5 font-mono text-[12px] text-muted-foreground whitespace-nowrap">
                        {(b.disbursed_at ?? b.period_closed_at ?? b.created_at).slice(0, 10)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* ── Monthly Gross Revenue Chart ─────────────────────────────────── */}
        <section className="rounded-xl border border-border bg-card p-6">
          <h2 className="text-[16px] font-medium text-foreground">Monthly gross revenue</h2>
          <p className="mt-0.5 text-[13px] text-muted-foreground">Last 6 months across all streams</p>
          <div className="mt-6 flex h-48 items-end justify-between gap-3 border-b border-border">
            {monthlyData.map(({ label, revenue }) => {
              const pct = Math.round((revenue / maxMonthly) * 100)
              const isBest = revenue === maxMonthly && revenue > 0
              const barHeight = Math.max(Math.round((pct / 100) * 150), 3)
              return (
                <div key={label} className="flex flex-1 flex-col items-center justify-end gap-1.5">
                  <span
                    className={`font-mono text-[11px] tabular-nums ${isBest ? 'text-foreground' : 'text-muted-foreground'}`}
                  >
                    {revenue > 0 ? revenue.toLocaleString('en-MY', { maximumFractionDigits: 0 }) : ''}
                  </span>
                  <div
                    className={`w-full max-w-20 rounded-t-[3px] ${isBest ? 'bg-primary' : 'bg-muted-foreground/25'}`}
                    style={{ height: `${barHeight}px` }}
                  />
                </div>
              )
            })}
          </div>
          <div className="mt-2 flex justify-between gap-3">
            {monthlyData.map(({ label }) => (
              <span key={label} className="flex-1 text-center font-mono text-[11px] text-muted-foreground">
                {label}
              </span>
            ))}
          </div>
        </section>

        {/* ── Recent Payments Breakdown ───────────────────────────────────── */}
        {recentPayments.length > 0 && (
          <section className="overflow-hidden rounded-xl border border-border bg-card">
            <div className="flex items-baseline justify-between border-b border-border px-5 py-3">
              <h2 className="text-[16px] font-medium text-foreground">Recent payments</h2>
              <span className="text-[12px] text-muted-foreground">
                Latest {recentPayments.length} completed payments
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-border text-[12px] text-muted-foreground">
                    <th className="py-3 px-5 font-medium">Stream</th>
                    <th className="py-3 px-5 font-medium text-right">Gross</th>
                    <th className="py-3 px-5 font-medium text-right">Pelikat Commission (%)</th>
                    <th className="py-3 px-5 font-medium text-right">Net Organizer Payout</th>
                    <th className="py-3 px-5 font-medium">Settlement</th>
                    <th className="py-3 px-5 font-medium">Date</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border text-[13px]">
                  {recentPayments.map((p) => (
                    <tr key={p.id}>
                      <td className="py-3 px-5 font-medium text-foreground">
                        {STREAM_LABELS[p.order_type] ?? statusLabel(p.order_type)}
                      </td>
                      <td className="py-3 px-5 text-right font-mono tabular-nums text-foreground">
                        {rm(p.gross)}
                      </td>
                      <td className="py-3 px-5 text-right font-mono tabular-nums text-muted-foreground">
                        {p.feePct.toFixed(2)}%
                      </td>
                      <td className="py-3 px-5 text-right font-mono tabular-nums font-medium text-foreground">
                        {rm(p.net)}
                      </td>
                      <td className="py-3 px-5">
                        <StatusTag
                          tone={batchTone(p.settlement_status ?? 'unsettled')}
                          status={p.settlement_status ?? 'unsettled'}
                        />
                      </td>
                      <td className="py-3 px-5 font-mono text-[12px] text-muted-foreground whitespace-nowrap">
                        {p.created_at.slice(0, 10)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </div>
    </div>
  )
}
