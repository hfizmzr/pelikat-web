'use client'

import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react'
import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { TableHead } from '@/components/ui/table'
import { cn, getInitials } from '@/lib/utils'

export const ITEMS_PER_PAGE = 25

/** A name's initials in a circle. Neutral: colour is kept for status, not identity. */
export function Initials({ name }: { name: string | null | undefined }) {
  return (
    <span
      aria-hidden="true"
      className="flex size-10 shrink-0 items-center justify-center rounded-full bg-secondary text-[13px] font-semibold text-secondary-foreground"
    >
      {getInitials(name)}
    </span>
  )
}

/** Column header that sorts the table. */
export function TableSortHeader({
  label,
  onSort,
  direction,
  className,
}: {
  label: string
  onSort: () => void
  /** Set when the table is sorted by this column. */
  direction?: 'asc' | 'desc'
  className?: string
}) {
  const Icon = direction === 'asc' ? ArrowUp : direction === 'desc' ? ArrowDown : ArrowUpDown
  return (
    <TableHead
      aria-sort={direction ? (direction === 'asc' ? 'ascending' : 'descending') : undefined}
      className={className}
    >
      <button
        type="button"
        className="-mx-2 flex h-11 cursor-pointer items-center gap-1.5 rounded-full px-2 outline-none transition-colors hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
        onClick={onSort}
      >
        {label}
        <Icon aria-hidden="true" className={cn('size-3.5', !direction && 'opacity-60')} />
      </button>
    </TableHead>
  )
}

/**
 * Shared pagination footer: "Showing x–y of N noun" plus prev/next. The
 * middle slot is table-specific (page-number buttons on organizers,
 * "Page X of Y" on applicants).
 */
export function TablePagination({
  rankedTotal,
  total,
  noun,
  currentPage,
  totalPages,
  onPrev,
  onNext,
  middle,
}: {
  rankedTotal: number
  total: number
  noun: string
  currentPage: number
  totalPages: number
  onPrev: () => void
  onNext: () => void
  middle?: ReactNode
}) {
  if (totalPages <= 1) return null

  return (
    <div className="flex flex-col items-center justify-between gap-3 px-6 pb-3 sm:flex-row">
      <p className="text-sm text-muted-foreground">
        Showing{' '}
        <span className="font-medium text-foreground">
          {(currentPage - 1) * ITEMS_PER_PAGE + 1}–
          {Math.min(currentPage * ITEMS_PER_PAGE, rankedTotal)}
        </span>{' '}
        of <span className="font-medium text-foreground">{total}</span> {noun}
      </p>
      <div className="flex flex-wrap items-center justify-center gap-1">
        <Button variant="outline" disabled={currentPage === 1} onClick={onPrev}>
          Previous
        </Button>
        {middle}
        <Button variant="outline" disabled={currentPage === totalPages} onClick={onNext}>
          Next
        </Button>
      </div>
    </div>
  )
}
