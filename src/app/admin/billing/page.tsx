'use client'

import { useState, useEffect, useCallback } from 'react'
import {
  CircleAlert,
  Download,
  LoaderCircle,
  RefreshCw,
} from 'lucide-react'
import { toast } from 'sonner'
import { AdminCard, WIDE } from '@/components/admin/admin-card'
import { NeedsRefundCard, type NeedsRefundItem } from '@/components/admin/needs-refund-card'
import { RefundPaymentButton } from '@/components/organizer/refund-payment-button'
import { DetailRow } from '@/components/app/detail-row'
import { Notice } from '@/components/app/notice'
import { PageHeader } from '@/components/app/page-header'
import { StatTile } from '@/components/app/stat-tile'
import { Button } from '@/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { StatusTag, statusLabel, type StatusTone } from '@/components/ui/status-tag'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { formatMYR, rowsToCsv } from '@/lib/utils'
import { malaysiaDate, malaysiaToday } from '@/lib/event-dates'

interface BillingSummary {
  grossVolume: string
  rawGrossVolume: number
  commissionEarned: string
  rawCommissionEarned: number
  pendingPayoutsPayable: string
  rawPendingPayoutsPayable: number
  disbursedPayouts: string
  rawDisbursedPayouts: number
  pendingCount: number
  readyBatchCount: number
}

interface BillingLedgerRow {
  id: string
  orderType: string
  organizerId: string | null
  organizerName: string
  description: string
  grossAmount: number
  feePctApplied: number
  platformFeeAmount: number
  netOrganizerAmount: number
  settlementStatus: 'unsettled' | 'queued' | 'disbursed' | 'not_applicable'
  paymentStatus: string
  providerRequestId: string | null
  paymentRail: string | null
  refundedAmount: number
  refundBlockedReason: string | null
  createdAt: string
}

interface PayoutBatchRow {
  id: string
  organizerId: string
  organizerName: string
  organizerEmail: string | null
  bankName: string | null
  bankAccountHolder: string | null
  scopeType: 'event_registration' | 'merch_deadline' | 'photo_sales' | 'combined'
  eventId: string | null
  eventName: string | null
  periodClosedAt: string | null
  grossTotal: number
  feeTotal: number
  netPayout: number
  status: 'ready' | 'processing' | 'disbursed' | 'failed'
  disbursedAt: string | null
  disbursedBy: string | null
  transferReference: string | null
  notes: string | null
  createdAt: string
  itemCount: number
}

const SCOPE_LABELS: Record<string, string> = {
  event_registration: 'Event registration',
  merch_deadline: 'Merch deadline',
  photo_sales: 'Photo sales',
  combined: 'Combined',
}

function settlementTone(status: string): StatusTone {
  if (status === 'disbursed') return 'success'
  if (status === 'ready' || status === 'queued') return 'primary'
  if (status === 'failed') return 'destructive'
  if (status === 'processing' || status === 'unsettled') return 'warning'
  return 'neutral'
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}

function exportLedgerToCSV(ledger: BillingLedgerRow[]) {
  const headers = [
    'Payment ID',
    'Organizer',
    'Description',
    'Order Type',
    'Gross (RM)',
    'Commission (%)',
    'Commission (RM)',
    'Net Payout (RM)',
    'Settlement Status',
    'Payment Status',
    'Date',
  ]
  const rows = ledger.map((row) => [
    row.id,
    row.organizerName,
    row.description,
    row.orderType,
    Number(row.grossAmount.toFixed(2)),
    Number(row.feePctApplied.toFixed(2)),
    Number(row.platformFeeAmount.toFixed(2)),
    Number(row.netOrganizerAmount.toFixed(2)),
    row.settlementStatus,
    row.paymentStatus,
    malaysiaDate(row.createdAt),
  ])
  const csv = rowsToCsv(headers, rows)
  downloadBlob(
    new Blob([csv], { type: 'text/csv;charset=utf-8;' }),
    `billing-ledger-${malaysiaToday()}.csv`,
  )
}

export default function AdminBillingPage() {
  const [summary, setSummary] = useState<BillingSummary | null>(null)
  const [ledger, setLedger] = useState<BillingLedgerRow[]>([])
  const [needsRefund, setNeedsRefund] = useState<NeedsRefundItem[]>([])
  const [batches, setBatches] = useState<PayoutBatchRow[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [payoutStatus, setPayoutStatus] = useState<string>('all')
  const [generating, setGenerating] = useState(false)
  const [exportingCsv, setExportingCsv] = useState(false)

  // Blast Payout modal state
  const [selectedBatch, setSelectedBatch] = useState<PayoutBatchRow | null>(null)
  const [transferReference, setTransferReference] = useState('')
  const [notes, setNotes] = useState('')
  const [modalError, setModalError] = useState<string | null>(null)
  const [disbursing, setDisbursing] = useState(false)

  const fetchAll = useCallback(
    async (statusFilter: string, isManual = false) => {
      if (isManual) setRefreshing(true)
      try {
        const [billingRes, payoutsRes] = await Promise.all([
          fetch('/api/admin/billing'),
          fetch(`/api/admin/payouts?status=${encodeURIComponent(statusFilter)}`),
        ])
        const billingJson = await billingRes.json()
        const payoutsJson = await payoutsRes.json()

        if (billingJson.success) {
          setSummary(billingJson.summary)
          setLedger(billingJson.ledger ?? [])
          setNeedsRefund(billingJson.needsRefund ?? [])
        } else {
          toast.error(billingJson.error || 'Failed to fetch billing data')
        }

        if (payoutsJson.success) {
          setBatches(payoutsJson.batches ?? [])
        } else {
          toast.error(payoutsJson.error || 'Failed to fetch payout batches')
        }

        if (isManual && billingJson.success && payoutsJson.success) {
          toast.success('Billing & payout data refreshed')
        }
      } catch {
        toast.error('Network error loading billing data')
      } finally {
        setLoading(false)
        if (isManual) setRefreshing(false)
      }
    },
    [],
  )

  useEffect(() => {
    fetchAll(payoutStatus)
  }, [fetchAll, payoutStatus])

  const handleGenerateBatches = async () => {
    setGenerating(true)
    try {
      const res = await fetch('/api/admin/payouts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'generate' }),
      })
      const json = await res.json()
      if (json.success) {
        const count = Number(json.createdCount ?? 0)
        toast.success(
          count > 0
            ? `Generated ${count} ready payout batch${count === 1 ? '' : 'es'}`
            : 'No new closed events or merch deadlines ready for settlement',
        )
        await fetchAll(payoutStatus)
      } else {
        toast.error(json.error || 'Failed to generate payout batches')
      }
    } catch {
      toast.error('Network error generating payout batches')
    } finally {
      setGenerating(false)
    }
  }

  const handleExportBankCsv = async () => {
    setExportingCsv(true)
    try {
      const exportStatus = payoutStatus === 'all' ? 'ready' : payoutStatus
      const res = await fetch(
        `/api/admin/payouts?format=csv&status=${encodeURIComponent(exportStatus)}`,
      )
      if (!res.ok) {
        const json = await res.json().catch(() => ({}))
        toast.error((json as { error?: string }).error || 'Failed to export bank CSV')
        return
      }
      const blob = await res.blob()
      downloadBlob(blob, `pelikat-payouts-${malaysiaToday()}.csv`)
      toast.success('Bank settlement CSV exported')
    } catch {
      toast.error('Network error exporting bank CSV')
    } finally {
      setExportingCsv(false)
    }
  }

  const openBlastModal = (batch: PayoutBatchRow) => {
    setSelectedBatch(batch)
    setTransferReference('')
    setNotes('')
    setModalError(null)
  }

  const handleConfirmDisburse = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!selectedBatch) return

    const trimmedRef = transferReference.trim()
    if (!trimmedRef) {
      setModalError('Transfer reference is required before marking a payout disbursed.')
      return
    }

    setDisbursing(true)
    setModalError(null)
    try {
      const res = await fetch(`/api/admin/payouts/${selectedBatch.id}/disburse`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          transferReference: trimmedRef,
          notes: notes.trim() || undefined,
        }),
      })
      const json = await res.json()
      if (!res.ok || !json.success) {
        setModalError(json.error || 'Failed to mark batch as disbursed')
        return
      }
      const emailNote =
        json.emailStatus === 'sent'
          ? 'Payout statement email sent.'
          : json.emailStatus === 'failed'
            ? 'Disbursed, but payout email failed to send.'
            : 'Disbursed (no organizer email sent).'
      toast.success(`Payout blasted to ${selectedBatch.organizerName}. ${emailNote}`)
      setSelectedBatch(null)
      await fetchAll(payoutStatus)
    } catch {
      setModalError('Network error confirming disbursement')
    } finally {
      setDisbursing(false)
    }
  }

  const readyBatchCount = summary?.readyBatchCount ?? 0
  const pendingCount = summary?.pendingCount ?? 0

  const metricCards = [
    {
      label: 'Gross volume',
      value: summary?.grossVolume || 'RM 0.00',
      sub: 'All completed platform payments',
    },
    {
      label: 'Pelikat commission earned',
      value: summary?.commissionEarned || 'RM 0.00',
      sub: 'Platform fee deducted from listed prices',
    },
    {
      label: 'Pending payouts payable',
      value: summary?.pendingPayoutsPayable || 'RM 0.00',
      sub: `${readyBatchCount} ready batch${readyBatchCount === 1 ? '' : 'es'} · ${pendingCount} pending order${pendingCount === 1 ? '' : 's'}`,
    },
    {
      label: 'Disbursed payouts',
      value: summary?.disbursedPayouts || 'RM 0.00',
      sub: 'Settled to organizer bank accounts',
    },
  ]

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="Billing & Payouts"
        description="Centralized runner payments, Pelikat commissions, and post-close organizer settlements"
        actions={
          <>
            <Button variant="outline" onClick={() => fetchAll(payoutStatus, true)} disabled={refreshing}>
              <RefreshCw aria-hidden="true" className={refreshing ? 'animate-spin' : undefined} />
              Refresh
            </Button>
            <Button
              onClick={() => {
                exportLedgerToCSV(ledger)
                toast.success('Billing ledger exported')
              }}
              disabled={ledger.length === 0}
            >
              <Download aria-hidden="true" />
              Export ledger
            </Button>
          </>
        }
      />

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {metricCards.map((m) => (
          <StatTile key={m.label} compact label={m.label} value={m.value} hint={m.sub} />
        ))}
      </div>

      <NeedsRefundCard items={needsRefund} onRefunded={() => fetchAll(payoutStatus)} />

      <Tabs defaultValue="ledger" className="gap-4">
        <TabsList className="w-full justify-start overflow-x-auto sm:w-fit">
          <TabsTrigger value="ledger">Revenue & commission ledger</TabsTrigger>
          <TabsTrigger value="settlements">
            Settlements & Blast Payout
            {(summary?.readyBatchCount ?? 0) > 0 && (
              <span className="ml-1 rounded-full bg-primary px-2 py-0.5 text-[12px] text-primary-foreground tabular-nums">
                {summary?.readyBatchCount}
              </span>
            )}
          </TabsTrigger>
        </TabsList>

        <TabsContent value="ledger">
          <AdminCard
            title="Transaction ledger"
            action={<span className="text-sm tabular-nums text-muted-foreground">{ledger.length} transactions</span>}
          >
            {loading ? (
              <div role="status" className="flex flex-col items-center gap-2 py-12 text-sm text-muted-foreground">
            <LoaderCircle aria-hidden="true" className="size-6 animate-spin" />
            Aggregating financial ledger...
          </div>
            ) : ledger.length === 0 ? (
              <p className="px-6 pt-4 pb-8 text-center text-muted-foreground">No payment records found</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead className="pl-6">Organizer</TableHead>
                    <TableHead className={WIDE}>Type</TableHead>
                    <TableHead className={`${WIDE} text-right`}>Gross</TableHead>
                    <TableHead className={`${WIDE} text-right`}>Commission</TableHead>
                    <TableHead className="text-right @max-3xl:pr-6">Net payout</TableHead>
                    <TableHead className={WIDE}>Settlement</TableHead>
                    <TableHead className={WIDE}>Date</TableHead>
                    <TableHead className="pr-6 text-right">Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {ledger.map((row) => {
                    const canRefund =
                      row.paymentStatus === 'completed' &&
                      row.settlementStatus !== 'queued' &&
                      row.settlementStatus !== 'disbursed' &&
                      Boolean(row.providerRequestId)
                    return (
                    <TableRow key={row.id}>
                      <TableCell className="pl-6 align-top whitespace-normal">
                        <p className="font-medium wrap-anywhere">{row.organizerName}</p>
                        <p className="text-[13px] wrap-anywhere text-muted-foreground">{row.description}</p>
                        <p className="text-[13px] text-muted-foreground @3xl:hidden">
                          {statusLabel(row.orderType)} · <span className="whitespace-nowrap">{malaysiaDate(row.createdAt)}</span>
                        </p>
                        <StatusTag
                          tone={settlementTone(row.settlementStatus)}
                          status={row.settlementStatus}
                          className="mt-1.5 @3xl:hidden"
                        />
                      </TableCell>
                      <TableCell className={`${WIDE} align-top`}>{statusLabel(row.orderType)}</TableCell>
                      <TableCell className={`${WIDE} text-right align-top tabular-nums`}>{formatMYR(row.grossAmount)}</TableCell>
                      <TableCell className={`${WIDE} text-right align-top tabular-nums`}>
                        <p>{formatMYR(row.platformFeeAmount)}</p>
                        <p className="text-[13px] text-muted-foreground">{Number(row.feePctApplied).toFixed(2)}%</p>
                      </TableCell>
                      <TableCell className="text-right align-top tabular-nums @max-3xl:pr-6">
                        <p className="font-semibold">{formatMYR(row.netOrganizerAmount)}</p>
                        <p className="text-[13px] text-muted-foreground @3xl:hidden">of {formatMYR(row.grossAmount)}</p>
                        <p className="text-[13px] text-muted-foreground @3xl:hidden">
                          fee {formatMYR(row.platformFeeAmount)} ({Number(row.feePctApplied).toFixed(2)}%)
                        </p>
                      </TableCell>
                      <TableCell className={`${WIDE} align-top`}>
                        <StatusTag tone={settlementTone(row.settlementStatus)} status={row.settlementStatus} />
                      </TableCell>
                      <TableCell className={`${WIDE} align-top tabular-nums text-muted-foreground`}>
                        {malaysiaDate(row.createdAt)}
                      </TableCell>
                      <TableCell className="pr-6 text-right align-top">
                        {canRefund && row.providerRequestId ? (
                          <RefundPaymentButton
                            providerRequestId={row.providerRequestId}
                            description={row.description}
                            amount={row.grossAmount}
                            paymentRail={row.paymentRail}
                            refundBlockedReason={row.refundBlockedReason}
                            onRefunded={() => fetchAll(payoutStatus)}
                          />
                        ) : row.paymentStatus === 'refunded' ? (
                          <StatusTag tone="destructive" status="refunded" />
                        ) : row.refundBlockedReason === 'manual_disbursement' ? (
                          <span className="text-[13px] text-muted-foreground">Manual refund</span>
                        ) : (
                          <span className="text-[13px] text-muted-foreground">—</span>
                        )}
                      </TableCell>
                    </TableRow>
                    )
                  })}
                </TableBody>
              </Table>
            )}
          </AdminCard>
        </TabsContent>

        <TabsContent value="settlements">
          <AdminCard
            title="Settlement batches"
            note="Post-close registration & merch payout batches ready for bank disbursement"
            action={
              <div className="flex flex-wrap items-center gap-2">
                <Select value={payoutStatus} onValueChange={setPayoutStatus}>
                  <SelectTrigger className="w-40" aria-label="Filter payout status">
                    <SelectValue placeholder="Filter status" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All statuses</SelectItem>
                    <SelectItem value="ready">Ready</SelectItem>
                    <SelectItem value="disbursed">Disbursed</SelectItem>
                    <SelectItem value="processing">Processing</SelectItem>
                    <SelectItem value="failed">Failed</SelectItem>
                  </SelectContent>
                </Select>
                <Button variant="outline" onClick={handleGenerateBatches} disabled={generating}>
                  {generating && <LoaderCircle aria-hidden="true" className="animate-spin" />}
                  Generate ready batches
                </Button>
                <Button variant="outline" onClick={handleExportBankCsv} disabled={exportingCsv || batches.length === 0}>
                  {exportingCsv ? (
                    <LoaderCircle aria-hidden="true" className="animate-spin" />
                  ) : (
                    <Download aria-hidden="true" />
                  )}
                  Export bank CSV
                </Button>
              </div>
            }
          >
            {loading ? (
              <div role="status" className="flex flex-col items-center gap-2 py-12 text-sm text-muted-foreground">
            <LoaderCircle aria-hidden="true" className="size-6 animate-spin" />
            Loading payout batches...
          </div>
            ) : batches.length === 0 ? (
              <p className="mx-auto max-w-md px-6 pt-4 pb-8 text-center text-pretty text-muted-foreground">
                No payout batches found. Click &ldquo;Generate ready batches&rdquo; after an
                event registration close date or merch order deadline passes.
              </p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead className="pl-6">Organizer & bank</TableHead>
                    <TableHead className={WIDE}>Scope</TableHead>
                    <TableHead className={`${WIDE} text-right`}>Gross</TableHead>
                    <TableHead className={`${WIDE} text-right`}>Net payout</TableHead>
                    <TableHead className={WIDE}>Status</TableHead>
                    <TableHead className={WIDE}>Transfer ref</TableHead>
                    <TableHead className={`${WIDE} pr-6 text-right`}>Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {batches.map((batch) => {
                    const scope = SCOPE_LABELS[batch.scopeType] ?? statusLabel(batch.scopeType)
                    const source = `${batch.eventName ? `${batch.eventName} · ` : ''}${batch.itemCount} payment${batch.itemCount === 1 ? '' : 's'}`
                    const closed = batch.periodClosedAt ? malaysiaDate(batch.periodClosedAt) : undefined
                    return (
                      // On narrow cards the cells stack, so the button sits under the batch.
                      <TableRow key={batch.id} className="@max-3xl:flex @max-3xl:flex-col">
                        <TableCell className="pl-6 align-top whitespace-normal @max-3xl:pr-6">
                          <p className="font-medium wrap-anywhere">{batch.organizerName}</p>
                          <p className="text-[13px] wrap-anywhere text-muted-foreground">
                            {batch.bankName
                              ? `${batch.bankName}${batch.bankAccountHolder ? ` · ${batch.bankAccountHolder}` : ''}`
                              : 'Bank details not set'}
                          </p>
                          <div className="text-[13px] text-muted-foreground @3xl:hidden">
                            <p className="wrap-anywhere">{scope} · {source}</p>
                            {closed && <p>Closed {closed}</p>}
                            <p className="mt-1.5 text-sm tabular-nums">
                              <span className="font-semibold text-foreground">{formatMYR(batch.netPayout)}</span>{' '}
                              of {formatMYR(batch.grossTotal)} (fee {formatMYR(batch.feeTotal)})
                            </p>
                            {batch.transferReference && <p className="wrap-anywhere">Ref {batch.transferReference}</p>}
                            {batch.notes && <p className="wrap-anywhere">{batch.notes}</p>}
                            <StatusTag tone={settlementTone(batch.status)} status={batch.status} className="mt-1.5" />
                          </div>
                        </TableCell>
                        <TableCell className={`${WIDE} align-top whitespace-normal`}>
                          <p>{scope}</p>
                          <p className="text-[13px] wrap-anywhere text-muted-foreground">{source}</p>
                          {closed && <p className="text-[13px] text-muted-foreground">Closed {closed}</p>}
                        </TableCell>
                        <TableCell className={`${WIDE} text-right align-top tabular-nums`}>
                          <p>{formatMYR(batch.grossTotal)}</p>
                          <p className="text-[13px] text-muted-foreground">fee {formatMYR(batch.feeTotal)}</p>
                        </TableCell>
                        <TableCell className={`${WIDE} text-right align-top font-semibold tabular-nums`}>
                          {formatMYR(batch.netPayout)}
                        </TableCell>
                        <TableCell className={`${WIDE} align-top`}>
                          <StatusTag tone={settlementTone(batch.status)} status={batch.status} />
                        </TableCell>
                        <TableCell className={`${WIDE} align-top whitespace-normal`}>
                          <p className="wrap-anywhere">{batch.transferReference ?? '—'}</p>
                          {batch.transferReference && batch.notes && (
                            <p className="text-[13px] wrap-anywhere text-muted-foreground">{batch.notes}</p>
                          )}
                        </TableCell>
                        <TableCell className="pr-6 align-top @max-3xl:pt-0 @max-3xl:pl-6 @3xl:text-right">
                          {batch.status === 'ready' ? (
                            <Button onClick={() => openBlastModal(batch)}>Blast Payout</Button>
                          ) : (
                            <span className="text-[13px] tabular-nums text-muted-foreground">
                              {batch.disbursedAt ? `Paid ${malaysiaDate(batch.disbursedAt)}` : '—'}
                            </span>
                          )}
                        </TableCell>
                      </TableRow>
                    )
                  })}
                </TableBody>
              </Table>
            )}
          </AdminCard>
        </TabsContent>
      </Tabs>

      {/* ── Blast Payout Confirmation Modal ──────────────────────────────── */}
      <Dialog
        open={Boolean(selectedBatch)}
        onOpenChange={(open) => {
          if (!open && !disbursing) setSelectedBatch(null)
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Blast Payout</DialogTitle>
            <DialogDescription>
              Confirm manual bank disbursement for{' '}
              <span className="font-medium text-foreground">{selectedBatch?.organizerName}</span>.
              This locks the batch as disbursed and sends an automated payout statement email.
            </DialogDescription>
          </DialogHeader>

          {selectedBatch && (
            <form onSubmit={handleConfirmDisburse} className="space-y-4">
              <dl className="flex flex-col gap-2 rounded-2xl bg-muted p-4 text-sm">
                <DetailRow label="Net payout">
                  <span className="font-semibold tabular-nums">{formatMYR(selectedBatch.netPayout)}</span>
                </DetailRow>
                <DetailRow label="Bank">
                  {selectedBatch.bankName
                    ? `${selectedBatch.bankName} (${selectedBatch.bankAccountHolder ?? '—'})`
                    : 'Not configured'}
                </DetailRow>
                <DetailRow label="Scope">
                  {SCOPE_LABELS[selectedBatch.scopeType] ?? selectedBatch.scopeType}
                  {selectedBatch.eventName ? ` · ${selectedBatch.eventName}` : ''}
                </DetailRow>
              </dl>

              <div className="flex flex-col gap-2">
                <Label htmlFor="blast-transfer-ref">Transfer reference *</Label>
                <Input
                  id="blast-transfer-ref"
                  placeholder="e.g. DUITNOW-20261210-88412"
                  value={transferReference}
                  onChange={(e) => {
                    setTransferReference(e.target.value)
                    if (modalError) setModalError(null)
                  }}
                  disabled={disbursing}
                />
              </div>

              <div className="flex flex-col gap-2">
                <Label htmlFor="blast-notes">Notes (optional)</Label>
                <Textarea
                  id="blast-notes"
                  rows={2}
                  placeholder="Optional internal settlement note"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  disabled={disbursing}
                />
              </div>

              {modalError && (
                <Notice tone="error" icon={CircleAlert} role="alert">
                  {modalError}
                </Notice>
              )}

              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setSelectedBatch(null)}
                  disabled={disbursing}
                >
                  Cancel
                </Button>
                <Button type="submit" disabled={disbursing}>
                  {disbursing && <LoaderCircle aria-hidden="true" className="animate-spin" />}
                  <span>Confirm Blast Payout</span>
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}
