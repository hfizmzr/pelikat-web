'use client'

import { useState, useMemo } from 'react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Trash2 } from "lucide-react"
import { Button } from '@/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { WIDE } from './admin-card'
import { Initials, ITEMS_PER_PAGE, TableSortHeader, TablePagination } from './table-shared'
import type { Organizer } from './types'
import { formatMoment } from '@/lib/event-dates'

interface ApplicantTableProps {
  applicants: Organizer[]
  onApprove: (applicant: Organizer) => void
  onReject: (applicant: Organizer) => void
  onDelete: (applicant: Organizer) => void
}

type SortKey = 'name' | 'contact_email' | 'created_at'
type SortDirection = 'asc' | 'desc'

export function ApplicantTable({
  applicants,
  onApprove,
  onReject,
  onDelete,
}: ApplicantTableProps) {
  const [sortKey, setSortKey] = useState<SortKey>('created_at')
  const [sortDirection, setSortDirection] = useState<SortDirection>('desc')
  const [currentPage, setCurrentPage] = useState(1)
  const [rejectDialogOpen, setRejectDialogOpen] = useState(false)
  const [selectedApplicant, setSelectedApplicant] = useState<Organizer | null>(null)
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false)

  const sortedApplicants = useMemo(() => {
    const sorted = [...applicants]
    sorted.sort((a, b) => {
      let aVal: string | null = a[sortKey]
      let bVal: string | null = b[sortKey]
      if (aVal === null) aVal = ''
      if (bVal === null) bVal = ''
      const comparison = String(aVal).localeCompare(String(bVal))
      return sortDirection === 'asc' ? comparison : -comparison
    })
    return sorted
  }, [applicants, sortKey, sortDirection])

  const totalPages = Math.ceil(sortedApplicants.length / ITEMS_PER_PAGE)
  const paginatedApplicants = sortedApplicants.slice(
    (currentPage - 1) * ITEMS_PER_PAGE,
    currentPage * ITEMS_PER_PAGE
  )

  const handleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDirection((prev) => (prev === 'asc' ? 'desc' : 'asc'))
    } else {
      setSortKey(key)
      setSortDirection('asc')
    }
    setCurrentPage(1)
  }

  const handleRejectClick = (applicant: Organizer) => {
    setSelectedApplicant(applicant)
    setRejectDialogOpen(true)
  }

  const handleDeleteClick = (applicant: Organizer) => {
    setSelectedApplicant(applicant)
    setDeleteDialogOpen(true)
  }

  const confirmReject = () => {
    if (selectedApplicant) {
      onReject(selectedApplicant)
      setRejectDialogOpen(false)
      setSelectedApplicant(null)
    }
  }

  const confirmDelete = () => {
    if (selectedApplicant) {
      onDelete(selectedApplicant)
      setDeleteDialogOpen(false)
      setSelectedApplicant(null)
    }
  }

  const sorted = (key: SortKey) => (sortKey === key ? sortDirection : undefined)
  const applied = (applicant: Organizer) =>
    formatMoment(applicant.created_at, { day: 'numeric', month: 'short', year: 'numeric' })

  return (
    <>
      <Dialog open={rejectDialogOpen} onOpenChange={setRejectDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reject application</DialogTitle>
            <DialogDescription>
              Are you sure you want to reject{' '}
              <strong className="text-foreground">{selectedApplicant?.name}</strong>? This will mark
              the application as rejected but keep the record in the database.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRejectDialogOpen(false)}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={confirmReject}>
              Reject
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete application</DialogTitle>
            <DialogDescription>
              Are you sure you want to permanently delete{' '}
              <strong className="text-foreground">{selectedApplicant?.name}</strong>? This action
              cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteDialogOpen(false)}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={confirmDelete}>
              Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {paginatedApplicants.length === 0 ? (
        <p className="px-6 pt-4 pb-8 text-center text-muted-foreground">No pending applications.</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableSortHeader label="Applicant" direction={sorted('name')} onSort={() => handleSort('name')} className="pl-6" />
              <TableSortHeader label="Email" direction={sorted('contact_email')} onSort={() => handleSort('contact_email')} className={WIDE} />
              <TableSortHeader label="Applied" direction={sorted('created_at')} onSort={() => handleSort('created_at')} className={WIDE} />
              <TableHead className={`${WIDE} pr-6 text-right`}>Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {paginatedApplicants.map((applicant) => (
              // On narrow cards the buttons wrap under the applicant.
              <TableRow key={applicant.id} className="@max-3xl:flex @max-3xl:flex-col">
                <TableCell className="pl-6 whitespace-normal">
                  <div className="flex items-center gap-3">
                    <Initials name={applicant.name} />
                    <div className="min-w-0">
                      <p className="font-medium wrap-anywhere">{applicant.name}</p>
                      <p className="text-[13px] wrap-anywhere text-muted-foreground">@{applicant.slug}</p>
                      <p className="text-[13px] wrap-anywhere text-muted-foreground @3xl:hidden">
                        {[applicant.contact_email, applied(applicant)].filter(Boolean).join(' · ')}
                      </p>
                    </div>
                  </div>
                </TableCell>
                <TableCell className={`${WIDE} text-muted-foreground`}>{applicant.contact_email || '—'}</TableCell>
                <TableCell className={`${WIDE} tabular-nums text-muted-foreground`}>{applied(applicant)}</TableCell>
                <TableCell className="pr-6 @max-3xl:pl-6">
                  <div className="flex items-center gap-2 @3xl:justify-end">
                    <Button onClick={() => onApprove(applicant)}>Approve</Button>
                    <Button variant="outline" onClick={() => handleRejectClick(applicant)}>
                      Reject
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="text-destructive"
                      onClick={() => handleDeleteClick(applicant)}
                      title="Delete application"
                      aria-label="Delete application"
                    >
                      <Trash2 aria-hidden="true" className="size-5" />
                    </Button>
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}

      <TablePagination
        rankedTotal={sortedApplicants.length}
        total={sortedApplicants.length}
        noun="applicants"
        currentPage={currentPage}
        totalPages={totalPages}
        onPrev={() => setCurrentPage(currentPage - 1)}
        onNext={() => setCurrentPage(currentPage + 1)}
        middle={
          <span className="px-3 text-sm text-muted-foreground">
            Page {currentPage} of {totalPages}
          </span>
        }
      />
    </>
  )
}
