import { createClient } from '@/lib/supabase/server'
import { ExportCsvButton } from '@/components/organizer/export-csv-button'
import { RefundPaymentButton } from '@/components/organizer/refund-payment-button'
import { StatusTag, statusLabel, type StatusTone } from '@/components/ui/status-tag'
import { PageHeader } from '@/components/app/page-header'
import { StatTile } from '@/components/app/stat-tile'
import { Card } from '@/components/ui/card'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { cn } from '@/lib/utils'
import { CircleAlert } from 'lucide-react'
import type { Metadata } from 'next'
import { malaysiaDate, malaysiaToday } from '@/lib/event-dates'

type FinancialPaymentRow = {
  id: string
  order_type: 'registration' | 'merch' | 'photo_unlock' | string
  provider_request_id: string | null
  payment_rail: string | null
  refund_blocked_reason: string | null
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

// Tables fold on narrow cards: hidden columns show as a line under the first or last cell instead.
const WIDE = 'hidden @3xl:table-cell'

function SectionHeading({ title, note }: { title: string; note: string }) {
  return (
    <div className="px-6">
      <h2 className="text-lg leading-snug font-semibold">{title}</h2>
      <p className="text-sm text-muted-foreground">{note}</p>
    </div>
  )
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
              'id, order_type, provider_request_id, payment_rail, refund_blocked_reason, amount, gross_amount, fee_pct_applied, platform_fee_amount, net_organizer_amount, refunded_amount, settlement_status, status, created_at',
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
  const grossByMonth = new Map<string, number>()
  for (const p of completedPayments) {
    const monthKey = malaysiaDate(p.created_at).slice(0, 7)
    grossByMonth.set(monthKey, (grossByMonth.get(monthKey) ?? 0) + p.gross)
  }
  const [year, month] = malaysiaToday().split('-').map(Number)
  const monthlyData = Array.from({ length: 6 }, (_, i) => {
    const firstDay = new Date(Date.UTC(year, month - 1 - (5 - i), 1))
    const label = firstDay.toLocaleDateString('en-MY', { month: 'short', year: '2-digit', timeZone: 'UTC' })
    const revenue = grossByMonth.get(firstDay.toISOString().slice(0, 7)) ?? 0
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
      malaysiaDate(p.created_at),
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
      malaysiaDate(b.disbursed_at ?? b.period_closed_at ?? b.created_at),
    ]),
  ]

  return (
    <div className="mx-auto flex w-full max-w-[1440px] flex-col gap-5 px-4 pt-2 pb-8 sm:px-6">
      {loadError && (
        <div role="alert" className="flex items-start gap-3 rounded-2xl bg-destructive/10 p-4 text-destructive">
          <CircleAlert aria-hidden="true" className="mt-0.5 size-5 shrink-0" />
          <p>Failed to load complete financial data: {loadError}</p>
        </div>
      )}
      <PageHeader
        title="Finance"
        description="Gross revenue, Pelikat commission, net organizer payouts, and bank settlement status"
        actions={
          <ExportCsvButton
            filename={`financial-report-${malaysiaToday()}.csv`}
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
        }
      />

      {/* ── KPI Summary Cards ───────────────────────────────────────────── */}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile
          compact
          label="Gross"
          value={rm(totalGross)}
          hint={`${completedPayments.length} completed payment${completedPayments.length === 1 ? '' : 's'}`}
        />
        <StatTile
          compact
          label="Pelikat Commission (RM)"
          value={rm(totalFee)}
          hint={`${weightedFeePct.toFixed(2)}% weighted average (no tax)`}
        />
        <StatTile compact label="Net Organizer Payout" value={rm(totalNet)} hint={`${rm(pendingRevenue)} awaiting runner payment`} />
        <StatTile
          compact
          label="Disbursed Payouts"
          value={rm(disbursedNet)}
          hint={`${disbursedBatches.length} disbursed · ${readyBatches.length} ready`}
        />
      </div>

      {/* ── Revenue by Stream (Registrations + Merch + Photos) ──────────── */}
      <Card className="@container gap-3 pt-5 pb-2">
        <SectionHeading title="Revenue by stream" note="Commission deducted from listed price" />
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="pl-6">Stream</TableHead>
              <TableHead className={cn(WIDE, 'text-right')}>Payments</TableHead>
              <TableHead className={cn(WIDE, 'text-right')}>Gross</TableHead>
              <TableHead className={cn(WIDE, 'text-right')}>Pelikat Commission (%)</TableHead>
              <TableHead className={cn(WIDE, 'text-right')}>Commission</TableHead>
              <TableHead className="pr-6 text-right">Net Payout</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {streams.map((s) => (
              <TableRow key={s.type}>
                <TableCell className="pl-6 whitespace-normal">
                  <p className="font-medium">{s.label}</p>
                  <p className="text-[13px] text-muted-foreground @3xl:hidden">
                    {s.count} payment{s.count === 1 ? '' : 's'} · {rm(s.fee)} commission ({s.avgPct.toFixed(2)}%)
                  </p>
                </TableCell>
                <TableCell className={cn(WIDE, 'text-right tabular-nums text-muted-foreground')}>{s.count}</TableCell>
                <TableCell className={cn(WIDE, 'text-right tabular-nums')}>{rm(s.gross)}</TableCell>
                <TableCell className={cn(WIDE, 'text-right tabular-nums text-muted-foreground')}>{s.avgPct.toFixed(2)}%</TableCell>
                <TableCell className={cn(WIDE, 'text-right tabular-nums text-muted-foreground')}>{rm(s.fee)}</TableCell>
                <TableCell className="pr-6 text-right tabular-nums">
                  <p className="font-semibold">{rm(s.net)}</p>
                  <p className="text-[13px] text-muted-foreground @3xl:hidden">of {rm(s.gross)}</p>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Card>

      {/* ── Payout Batches & Transfer References ────────────────────────── */}
      <Card className="@container gap-3 pt-5 pb-2">
        <SectionHeading title="Payout batches" note="Post-close settlements blasted by Pelikat Admin" />
        {batches.length === 0 ? (
          <p className="mx-auto max-w-md px-6 pt-4 pb-8 text-center text-pretty text-muted-foreground">
            No payout batches yet. Batches are generated after event registration closes or
            merch order deadlines pass.
          </p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="pl-6">Scope</TableHead>
                <TableHead className={cn(WIDE, 'text-right')}>Gross</TableHead>
                <TableHead className={cn(WIDE, 'text-right')}>Commission</TableHead>
                <TableHead className="text-right @max-3xl:pr-6">Net Payout</TableHead>
                <TableHead className={WIDE}>Status</TableHead>
                <TableHead className={WIDE}>Transfer Reference</TableHead>
                <TableHead className={cn(WIDE, 'pr-6')}>Date</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {batches.map((b) => {
                const date = malaysiaDate(b.disbursed_at ?? b.period_closed_at ?? b.created_at)
                return (
                  <TableRow key={b.id}>
                    <TableCell className="pl-6 align-top whitespace-normal">
                      <p className="font-medium">{SCOPE_LABELS[b.scope_type] ?? statusLabel(b.scope_type)}</p>
                      {b.events?.name && <p className="text-[13px] text-muted-foreground">{b.events.name}</p>}
                      <p className="text-[13px] tabular-nums text-muted-foreground @3xl:hidden">
                        {rm(Number(b.fee_total ?? 0))} commission
                      </p>
                      <p className="text-[13px] wrap-anywhere text-muted-foreground @3xl:hidden">
                        {b.transfer_reference ? `${b.transfer_reference} · ${date}` : date}
                      </p>
                      <StatusTag tone={batchTone(b.status)} status={b.status} className="mt-1.5 @3xl:hidden" />
                    </TableCell>
                    <TableCell className={cn(WIDE, 'text-right align-top tabular-nums')}>{rm(Number(b.gross_total ?? 0))}</TableCell>
                    <TableCell className={cn(WIDE, 'text-right align-top tabular-nums text-muted-foreground')}>
                      {rm(Number(b.fee_total ?? 0))}
                    </TableCell>
                    <TableCell className="text-right align-top tabular-nums @max-3xl:pr-6">
                      <p className="font-semibold">{rm(Number(b.net_payout ?? 0))}</p>
                      <p className="text-[13px] text-muted-foreground @3xl:hidden">of {rm(Number(b.gross_total ?? 0))}</p>
                    </TableCell>
                    <TableCell className={cn(WIDE, 'align-top')}>
                      <StatusTag tone={batchTone(b.status)} status={b.status} />
                    </TableCell>
                    <TableCell className={cn(WIDE, 'align-top wrap-anywhere whitespace-normal')}>{b.transfer_reference ?? '—'}</TableCell>
                    <TableCell className={cn(WIDE, 'pr-6 align-top tabular-nums text-muted-foreground')}>{date}</TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        )}
      </Card>

      {/* ── Monthly Gross Revenue Chart ─────────────────────────────────── */}
      <Card className="gap-6 pt-5">
        <SectionHeading title="Monthly gross revenue" note="Last 6 months across all streams" />
        <div className="grid grid-cols-6 gap-1.5 px-4 sm:gap-3 sm:px-6">
          {monthlyData.map(({ label, revenue }) => {
            const pct = Math.round((revenue / maxMonthly) * 100)
            const isBest = revenue === maxMonthly && revenue > 0
            const barHeight = Math.max(Math.round((pct / 100) * 150), 3)
            return (
              <div key={label} className="flex min-w-0 flex-col items-center text-[12px] tabular-nums">
                <div className="flex h-48 w-full flex-col items-center justify-end gap-1.5">
                  <span className={isBest ? 'font-semibold' : 'text-muted-foreground'}>
                    {revenue > 0 ? revenue.toLocaleString('en-MY', { maximumFractionDigits: 0 }) : ''}
                  </span>
                  <div
                    className={cn('w-full max-w-20 rounded-t-lg', isBest ? 'bg-primary' : 'bg-chart-5')}
                    style={{ height: `${barHeight}px` }}
                  />
                </div>
                <span className="mt-2 whitespace-nowrap text-muted-foreground">{label}</span>
              </div>
            )
          })}
        </div>
      </Card>

      {/* ── Recent Payments Breakdown ───────────────────────────────────── */}
      {recentPayments.length > 0 && (
        <Card className="@container gap-3 pt-5 pb-2">
          <SectionHeading title="Recent payments" note={`Latest ${recentPayments.length} completed payments`} />
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="pl-6">Stream</TableHead>
                <TableHead className={cn(WIDE, 'text-right')}>Gross</TableHead>
                <TableHead className={cn(WIDE, 'text-right')}>Pelikat Commission (%)</TableHead>
                <TableHead className="text-right @max-3xl:pr-6">Net Payout</TableHead>
                <TableHead className={WIDE}>Settlement</TableHead>
                <TableHead className={WIDE}>Date</TableHead>
                <TableHead className="pr-6 text-right">Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {recentPayments.map((p) => {
                const tag = (className?: string) => (
                  <StatusTag
                    tone={batchTone(p.settlement_status ?? 'unsettled')}
                    status={p.settlement_status ?? 'unsettled'}
                    className={className}
                  />
                )
                const canRefund =
                  p.status === 'completed' &&
                  p.settlement_status === 'unsettled' &&
                  Boolean(p.provider_request_id)
                return (
                  <TableRow key={p.id}>
                    <TableCell className="pl-6 align-top whitespace-normal">
                      <p className="font-medium">{STREAM_LABELS[p.order_type] ?? statusLabel(p.order_type)}</p>
                      <p className="text-[13px] text-muted-foreground @3xl:hidden">
                        {malaysiaDate(p.created_at)} · {p.feePct.toFixed(2)}% fee
                      </p>
                      {tag('mt-1.5 @3xl:hidden')}
                    </TableCell>
                    <TableCell className={cn(WIDE, 'text-right tabular-nums')}>{rm(p.gross)}</TableCell>
                    <TableCell className={cn(WIDE, 'text-right tabular-nums text-muted-foreground')}>{p.feePct.toFixed(2)}%</TableCell>
                    <TableCell className="text-right align-top tabular-nums @max-3xl:pr-6">
                      <p className="font-semibold">{rm(p.net)}</p>
                      <p className="text-[13px] text-muted-foreground @3xl:hidden">of {rm(p.gross)}</p>
                    </TableCell>
                    <TableCell className={WIDE}>{tag()}</TableCell>
                    <TableCell className={cn(WIDE, 'tabular-nums text-muted-foreground')}>{malaysiaDate(p.created_at)}</TableCell>
                    <TableCell className="pr-6 text-right align-top">
                      {canRefund && p.provider_request_id ? (
                        <RefundPaymentButton
                          providerRequestId={p.provider_request_id}
                          description={`${STREAM_LABELS[p.order_type] ?? statusLabel(p.order_type)} (${malaysiaDate(p.created_at)})`}
                          amount={p.gross}
                          paymentRail={p.payment_rail}
                          refundBlockedReason={p.refund_blocked_reason}
                        />
                      ) : (
                        <span className="text-[13px] text-muted-foreground">—</span>
                      )}
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        </Card>
      )}
    </div>
  )
}
