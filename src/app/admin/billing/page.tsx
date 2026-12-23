'use client'

import { useState, useEffect, useCallback } from 'react'
import {
  Banknote,
  Download,
  Loader2,
  ReceiptText,
  RefreshCw,
  Send,
  Sparkles,
} from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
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
import { rowsToCsv } from '@/lib/utils'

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

function formatRM(value: number) {
  return `RM ${Number(value || 0).toLocaleString('en-MY', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`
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
    row.createdAt.slice(0, 10),
  ])
  const csv = rowsToCsv(headers, rows)
  downloadBlob(
    new Blob([csv], { type: 'text/csv;charset=utf-8;' }),
    `billing-ledger-${new Date().toISOString().slice(0, 10)}.csv`,
  )
}

export default function AdminBillingPage() {
  const [summary, setSummary] = useState<BillingSummary | null>(null)
  const [ledger, setLedger] = useState<BillingLedgerRow[]>([])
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
      downloadBlob(blob, `pelikat-payouts-${new Date().toISOString().slice(0, 10)}.csv`)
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
    <div className="flex flex-col gap-8 font-inter text-foreground">
      {/* ── Page Header ──────────────────────────────────────────────────── */}
      <div className="flex flex-col lg:flex-row items-start lg:items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-[28px] leading-9 font-medium text-foreground">Billing & Payouts</h1>
          <p className="mt-1 text-[14px] text-muted-foreground">
            Centralized runner payments, Pelikat commissions, and post-close organizer settlements
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => fetchAll(payoutStatus, true)}
            disabled={refreshing}
          >
            <RefreshCw className={`size-4 ${refreshing ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </Button>
          <Button
            size="sm"
            onClick={() => {
              exportLedgerToCSV(ledger)
              toast.success('Billing ledger exported')
            }}
            disabled={ledger.length === 0}
          >
            <Download className="size-4" />
            <span>Export ledger</span>
          </Button>
        </div>
      </div>

      {/* ── KPI Cards ────────────────────────────────────────────────────── */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {metricCards.map((m) => (
          <div key={m.label} className="rounded-xl bg-card border border-border p-5 flex flex-col gap-2">
            <span className="text-[13px] text-muted-foreground">{m.label}</span>
            <span className="text-[28px] font-medium leading-none text-foreground tabular-nums">
              {m.value}
            </span>
            <p className="text-[13px] text-muted-foreground">{m.sub}</p>
          </div>
        ))}
      </div>

      {/* ── Tabs: Ledger vs Settlements & Blast Payout ───────────────────── */}
      <Tabs defaultValue="ledger" className="gap-4">
        <TabsList className="w-full sm:w-fit overflow-x-auto justify-start">
          <TabsTrigger value="ledger">Revenue & commission ledger</TabsTrigger>
          <TabsTrigger value="settlements">
            Settlements & Blast Payout
            {(summary?.readyBatchCount ?? 0) > 0 && (
              <span className="ml-1 rounded-full bg-primary/15 px-1.5 py-0.5 font-mono text-[11px] text-primary">
                {summary?.readyBatchCount}
              </span>
            )}
          </TabsTrigger>
        </TabsList>

        {/* ── Ledger Tab ───────────────────────────────────────────────── */}
        <TabsContent value="ledger">
          <div className="rounded-xl bg-card border border-border/40 overflow-hidden">
            <div className="p-5 border-b border-border/30 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ReceiptText className="text-primary size-5" />
                <h2 className="font-jakarta font-medium text-[18px] text-foreground">
                  Transaction ledger
                </h2>
              </div>
              <span className="text-[12px] text-muted-foreground font-mono">
                {ledger.length} transactions
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-border/30">
                    {[
                      'Organizer',
                      'Description',
                      'Type',
                      'Gross',
                      'Fee %',
                      'Commission',
                      'Net payout',
                      'Settlement',
                      'Date',
                    ].map((h) => (
                      <th key={h} className="py-3 px-3 text-[11px] font-medium text-muted-foreground whitespace-nowrap">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-accent/30 text-[13px]">
                  {loading ? (
                    <tr>
                      <td colSpan={9} className="py-16 text-center text-muted-foreground">
                        <Loader2 className="h-7 w-7 animate-spin mx-auto text-primary mb-2" />
                        <span>Aggregating financial ledger...</span>
                      </td>
                    </tr>
                  ) : ledger.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="py-16 text-center text-muted-foreground">
                        No payment records found
                      </td>
                    </tr>
                  ) : (
                    ledger.map((row) => (
                      <tr key={row.id} className="hover:bg-card/50 transition-colors">
                        <td className="py-3 px-3 font-medium text-foreground max-w-[160px] truncate" title={row.organizerName}>
                          {row.organizerName}
                        </td>
                        <td className="py-3 px-3 text-muted-foreground max-w-[190px] truncate" title={row.description}>
                          {row.description}
                        </td>
                        <td className="py-3 px-3">
                          <span className="inline-block max-w-32 truncate px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-primary/10 text-primary border border-primary/20">
                            {statusLabel(row.orderType)}
                          </span>
                        </td>
                        <td className="py-3 px-3 font-mono tabular-nums text-foreground whitespace-nowrap">
                          {formatRM(row.grossAmount)}
                        </td>
                        <td className="py-3 px-3 font-mono tabular-nums text-muted-foreground whitespace-nowrap">
                          {Number(row.feePctApplied).toFixed(2)}%
                        </td>
                        <td className="py-3 px-3 font-mono tabular-nums text-foreground whitespace-nowrap">
                          {formatRM(row.platformFeeAmount)}
                        </td>
                        <td className="py-3 px-3 font-mono tabular-nums font-medium text-foreground whitespace-nowrap">
                          {formatRM(row.netOrganizerAmount)}
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          <StatusTag
                            tone={settlementTone(row.settlementStatus)}
                            status={row.settlementStatus}
                          />
                        </td>
                        <td className="py-3 px-3 font-mono text-[12px] text-muted-foreground whitespace-nowrap">
                          {row.createdAt.slice(0, 10)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </TabsContent>

        {/* ── Settlements & Blast Payout Tab ───────────────────────────── */}
        <TabsContent value="settlements">
          <div className="rounded-xl bg-card border border-border/40 overflow-hidden">
            <div className="p-5 border-b border-border/30 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
              <div className="flex items-center gap-2">
                <Banknote className="text-primary size-5" />
                <div>
                  <h2 className="font-jakarta font-medium text-[18px] text-foreground">
                    Settlement batches
                  </h2>
                  <p className="text-[12px] text-muted-foreground">
                    Post-close registration & merch payout batches ready for bank disbursement
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Select value={payoutStatus} onValueChange={setPayoutStatus}>
                  <SelectTrigger className="w-[150px]" aria-label="Filter payout status">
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

                <Button
                  variant="outline"
                  size="sm"
                  onClick={handleGenerateBatches}
                  disabled={generating}
                >
                  {generating ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <Sparkles className="size-4" />
                  )}
                  <span>Generate ready batches</span>
                </Button>

                <Button
                  variant="outline"
                  size="sm"
                  onClick={handleExportBankCsv}
                  disabled={exportingCsv || batches.length === 0}
                >
                  {exportingCsv ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <Download className="size-4" />
                  )}
                  <span>Export bank CSV</span>
                </Button>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-border/30">
                    {[
                      'Organizer & bank',
                      'Scope',
                      'Closed',
                      'Gross',
                      'Fee',
                      'Net payout',
                      'Status',
                      'Transfer ref',
                      'Action',
                    ].map((h) => (
                      <th key={h} className="py-3 px-4 text-[11px] font-medium text-muted-foreground">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-accent/30 text-[13px]">
                  {loading ? (
                    <tr>
                      <td colSpan={9} className="py-16 text-center text-muted-foreground">
                        <Loader2 className="h-7 w-7 animate-spin mx-auto text-primary mb-2" />
                        <span>Loading payout batches...</span>
                      </td>
                    </tr>
                  ) : batches.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="py-16 text-center text-muted-foreground">
                        No payout batches found. Click &ldquo;Generate ready batches&rdquo; after an
                        event registration close date or merch order deadline passes.
                      </td>
                    </tr>
                  ) : (
                    batches.map((batch) => (
                      <tr key={batch.id} className="hover:bg-card/50 transition-colors">
                        <td className="py-3.5 px-4">
                          <div className="font-medium text-foreground">{batch.organizerName}</div>
                          <div className="text-[11px] text-muted-foreground">
                            {batch.bankName
                              ? `${batch.bankName}${batch.bankAccountHolder ? ` · ${batch.bankAccountHolder}` : ''}`
                              : 'Bank details not set'}
                          </div>
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="text-foreground">
                            {SCOPE_LABELS[batch.scopeType] ?? statusLabel(batch.scopeType)}
                          </div>
                          <div className="text-[11px] text-muted-foreground">
                            {batch.eventName ? `${batch.eventName} · ` : ''}
                            {batch.itemCount} payment{batch.itemCount === 1 ? '' : 's'}
                          </div>
                        </td>
                        <td className="py-3.5 px-4 font-mono text-[12px] text-muted-foreground whitespace-nowrap">
                          {batch.periodClosedAt ? batch.periodClosedAt.slice(0, 10) : '—'}
                        </td>
                        <td className="py-3.5 px-4 font-mono tabular-nums text-foreground">
                          {formatRM(batch.grossTotal)}
                        </td>
                        <td className="py-3.5 px-4 font-mono tabular-nums text-muted-foreground">
                          {formatRM(batch.feeTotal)}
                        </td>
                        <td className="py-3.5 px-4 font-mono tabular-nums font-medium text-foreground">
                          {formatRM(batch.netPayout)}
                        </td>
                        <td className="py-3.5 px-4">
                          <StatusTag tone={settlementTone(batch.status)} status={batch.status} />
                        </td>
                        <td className="py-3.5 px-4 text-[12px]">
                          {batch.transferReference ? (
                            <div>
                              <span className="font-mono text-foreground">{batch.transferReference}</span>
                              {batch.notes && (
                                <p className="text-[11px] text-muted-foreground truncate max-w-[160px]">
                                  {batch.notes}
                                </p>
                              )}
                            </div>
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </td>
                        <td className="py-3.5 px-4">
                          {batch.status === 'ready' ? (
                            <Button size="sm" onClick={() => openBlastModal(batch)}>
                              <Send className="size-3.5" />
                              <span>Blast Payout</span>
                            </Button>
                          ) : (
                            <span className="text-[11px] text-muted-foreground font-mono">
                              {batch.disbursedAt ? batch.disbursedAt.slice(0, 10) : '—'}
                            </span>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </TabsContent>
      </Tabs>

      {/* ── Blast Payout Confirmation Modal ──────────────────────────────── */}
      <Dialog
        open={Boolean(selectedBatch)}
        onOpenChange={(open) => {
          if (!open && !disbursing) setSelectedBatch(null)
        }}
      >
        <DialogContent className="sm:max-w-[460px]">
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
              <div className="rounded-lg border border-border bg-muted/40 p-3 text-[13px] space-y-1">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Net payout</span>
                  <span className="font-mono font-medium text-foreground">
                    {formatRM(selectedBatch.netPayout)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Bank</span>
                  <span className="text-foreground">
                    {selectedBatch.bankName
                      ? `${selectedBatch.bankName} (${selectedBatch.bankAccountHolder ?? '—'})`
                      : 'Not configured'}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Scope</span>
                  <span className="text-foreground">
                    {SCOPE_LABELS[selectedBatch.scopeType] ?? selectedBatch.scopeType}
                    {selectedBatch.eventName ? ` · ${selectedBatch.eventName}` : ''}
                  </span>
                </div>
              </div>

              <div className="space-y-1.5">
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

              <div className="space-y-1.5">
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
                <p role="alert" className="text-[12px] text-destructive bg-destructive/10 rounded-md px-3 py-2">
                  {modalError}
                </p>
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
                  {disbursing && <Loader2 className="size-4 animate-spin" />}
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
