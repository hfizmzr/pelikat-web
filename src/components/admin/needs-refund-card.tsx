'use client'

import { TriangleAlert } from 'lucide-react'
import { AdminCard } from '@/components/admin/admin-card'
import { RefundPaymentButton } from '@/components/organizer/refund-payment-button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { StatusTag } from '@/components/ui/status-tag'
import { formatMYR } from '@/lib/utils'

export interface NeedsRefundItem {
  id: string
  reason: 'duplicate_registration' | 'merch_paid_after_cancel'
  providerRequestId: string | null
  orderType: string
  amount: number
  paymentRail: string | null
  refundBlockedReason: string | null
  description: string
  createdAt: string
}

interface NeedsRefundCardProps {
  items: NeedsRefundItem[]
  onRefunded: () => void
}

function reasonLabel(reason: NeedsRefundItem['reason']): string {
  return reason === 'duplicate_registration'
    ? 'Duplicate payment'
    : 'Paid after cancel'
}

export function NeedsRefundCard({ items, onRefunded }: NeedsRefundCardProps) {
  if (items.length === 0) return null

  return (
    <AdminCard
      title="Needs refund"
      note="Duplicate race payments or merch payments received after checkout cancellation."
      action={
        <span className="inline-flex items-center gap-1.5 rounded-full bg-destructive/10 px-2.5 py-0.5 text-[13px] font-medium text-destructive tabular-nums">
          <TriangleAlert aria-hidden="true" className="size-3.5" />
          {items.length} {items.length === 1 ? 'payment' : 'payments'}
        </span>
      }
    >
      <Table>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead className="pl-6">Reason</TableHead>
            <TableHead>Description</TableHead>
            <TableHead className="text-right">Amount</TableHead>
            <TableHead className="pr-6 text-right">Action</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {items.map((item) => (
            <TableRow key={item.id}>
              <TableCell className="pl-6 align-top">
                <StatusTag tone="destructive" status={reasonLabel(item.reason)} />
              </TableCell>
              <TableCell className="align-top whitespace-normal">
                <p className="font-medium wrap-anywhere">{item.description}</p>
                {item.providerRequestId && (
                  <p className="text-[13px] text-muted-foreground font-mono break-all">
                    {item.providerRequestId}
                  </p>
                )}
              </TableCell>
              <TableCell className="text-right align-top tabular-nums font-medium">
                {formatMYR(item.amount)}
              </TableCell>
              <TableCell className="pr-6 text-right align-top">
                {item.providerRequestId && item.refundBlockedReason !== 'manual_disbursement' ? (
                  <RefundPaymentButton
                    providerRequestId={item.providerRequestId}
                    description={item.description}
                    amount={item.amount}
                    paymentRail={item.paymentRail}
                    refundBlockedReason={item.refundBlockedReason}
                    onRefunded={onRefunded}
                  />
                ) : (
                  <span className="text-[13px] text-muted-foreground">Manual refund</span>
                )}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </AdminCard>
  )
}
