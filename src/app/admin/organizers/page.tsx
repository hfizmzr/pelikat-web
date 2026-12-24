'use client'

import { useState, useEffect } from 'react'
import { createClient } from '@/lib/supabase/client'
import { Building2, LoaderCircle, Plus } from "lucide-react"
import { EmptyState } from '@/components/app/empty-state'
import { PageHeader } from '@/components/app/page-header'
import { AdminCard, WIDE } from '@/components/admin/admin-card'
import { Button } from '@/components/ui/button'
import { StatusTag } from '@/components/ui/status-tag'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { OrganizerTable } from '@/components/admin/organizer-table'
import { ApplicantTable } from '@/components/admin/applicant-table'
import { OrganizerFormDialog } from '@/components/admin/organizer-form'
import { notifyOrganizersChanged } from '@/components/layout/admin-sidebar'
import type { Organizer } from '@/components/admin/types'
import { logAudit } from '@/lib/audit'

const supabase = createClient()

const count = (n: number) => <span className="text-sm font-medium tabular-nums text-muted-foreground">{n}</span>

const formatDate = (value: string | null) =>
  value
    ? new Date(value).toLocaleDateString('en-MY', {
        timeZone: 'Asia/Kuala_Lumpur',
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      })
    : '—'

export default function AdminOrganizersPage() {
  const [organizers, setOrganizers] = useState<Organizer[]>([])
  const [applicants, setApplicants] = useState<Organizer[]>([])
  const [rejected, setRejected] = useState<Organizer[]>([])
  const [loading, setLoading] = useState(true)
  const [createOpen, setCreateOpen] = useState(false)
  const [editOpen, setEditOpen] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [selectedOrganizer, setSelectedOrganizer] = useState<Organizer | null>(null)
  const [deleting, setDeleting] = useState(false)

  useEffect(() => {
    async function fetchOrganizers() {
      const { data } = await supabase
        .from('organizers')
        .select('*')
        .order('created_at', { ascending: false })
      if (data) {
        // Rejected: inactive rows with rejected_at set
        const rejectedRows = data.filter(
          (org) => !org.is_active && Boolean(org.rejected_at)
        )
        // Organizer table: all approved or active (non-rejected) organizers
        const allOrganizers = data.filter(
          (org) =>
            !(!org.is_active && Boolean(org.rejected_at)) &&
            (Boolean(org.approved_at) || org.is_active === true)
        )
        // Pending: only true new applicants (never approved, not rejected, inactive)
        const pending = data.filter(
          (org) => org.is_active === false && !org.approved_at && !org.rejected_at
        )
        setOrganizers(allOrganizers)
        setApplicants(pending)
        setRejected(rejectedRows)
      }
      setLoading(false)
    }
    fetchOrganizers()
  }, [])

  const activeOrganizersCount = organizers.filter((o) => o.is_active).length

  const handleCreate = (organizer: Organizer) => {
    setOrganizers((prev) => [organizer, ...prev])
    notifyOrganizersChanged()
  }

  const handleUpdate = (organizer: Organizer) => {
    setOrganizers((prev) =>
      prev.map((o) => (o.id === organizer.id ? organizer : o))
    )
  }

  const handleEdit = (organizer: Organizer) => {
    setSelectedOrganizer(organizer)
    setEditOpen(true)
  }

  const handleDelete = (organizer: Organizer) => {
    setSelectedOrganizer(organizer)
    setDeleteOpen(true)
  }

  const handleConfirmDelete = async () => {
    if (!selectedOrganizer) return
    setDeleting(true)

    const { error } = await supabase
      .from('organizers')
      .delete()
      .eq('id', selectedOrganizer.id)

    if (!error) {
      await logAudit(supabase, 'admin_delete_organizer', selectedOrganizer.id, {
        name: selectedOrganizer.name,
        email: selectedOrganizer.contact_email,
      })
      setOrganizers((prev) => prev.filter((o) => o.id !== selectedOrganizer.id))
      setApplicants((prev) => prev.filter((o) => o.id !== selectedOrganizer.id))
      setRejected((prev) => prev.filter((o) => o.id !== selectedOrganizer.id))
      notifyOrganizersChanged()
    }
    setDeleting(false)
    setDeleteOpen(false)
    setSelectedOrganizer(null)
  }

  const handleToggleActive = async (organizer: Organizer) => {
    const { error } = await supabase
      .from('organizers')
      .update({ is_active: !organizer.is_active })
      .eq('id', organizer.id)

    if (!error) {
      const updated = { ...organizer, is_active: !organizer.is_active }
      await logAudit(supabase, updated.is_active ? 'admin_activate_organizer' : 'admin_deactivate_organizer', organizer.id, {
        name: organizer.name,
        previous_state: { is_active: organizer.is_active },
        new_state: { is_active: updated.is_active },
      })
      if (updated.is_active) {
        setApplicants((prev) => prev.filter((o) => o.id !== updated.id))
        setOrganizers((prev) => {
          const exists = prev.some((o) => o.id === updated.id)
          return exists
            ? prev.map((o) => (o.id === updated.id ? updated : o))
            : [updated, ...prev]
        })
      } else {
        setOrganizers((prev) =>
          prev.map((o) => (o.id === updated.id ? updated : o))
        )
      }
      notifyOrganizersChanged()
    }
  }

  const handleApprove = async (applicant: Organizer) => {
    const now = new Date().toISOString()
    const { error } = await supabase
      .from('organizers')
      .update({ is_active: true, approved_at: now })
      .eq('id', applicant.id)

    if (!error) {
      const approved = { ...applicant, is_active: true, approved_at: now }
      await logAudit(supabase, 'admin_approve_organizer', applicant.id, {
        name: applicant.name,
        email: applicant.contact_email,
      })
      setApplicants((prev) => prev.filter((o) => o.id !== approved.id))
      setOrganizers((prev) => [approved, ...prev])
      notifyOrganizersChanged()
    }
  }

  const handleReject = async (applicant: Organizer) => {
    const rejectedAt = new Date().toISOString()
    const { error } = await supabase
      .from('organizers')
      .update({ rejected_at: rejectedAt })
      .eq('id', applicant.id)

    if (!error) {
      await logAudit(supabase, 'admin_reject_organizer', applicant.id, {
        name: applicant.name,
        email: applicant.contact_email,
      })
      setApplicants((prev) => prev.filter((o) => o.id !== applicant.id))
      setRejected((prev) => [{ ...applicant, rejected_at: rejectedAt }, ...prev])
      notifyOrganizersChanged()
    }
  }

  const handleDeleteApplicant = async (applicant: Organizer) => {
    const { error } = await supabase
      .from('organizers')
      .delete()
      .eq('id', applicant.id)

    if (!error) {
      await logAudit(supabase, 'admin_delete_applicant', applicant.id, {
        name: applicant.name,
        email: applicant.contact_email,
      })
      setApplicants((prev) => prev.filter((o) => o.id !== applicant.id))
      notifyOrganizersChanged()
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="Organizers"
        description="Organizer accounts and new applications"
        actions={
          <Button onClick={() => setCreateOpen(true)}>
            <Plus aria-hidden="true" />
            Add organizer
          </Button>
        }
      />

      <OrganizerFormDialog open={createOpen} onOpenChange={setCreateOpen} onSuccess={handleCreate} />

      <OrganizerFormDialog
        organizer={selectedOrganizer}
        open={editOpen}
        onOpenChange={setEditOpen}
        onSuccess={handleUpdate}
      />

      <Dialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete organizer</DialogTitle>
            <DialogDescription>
              Are you sure you want to delete{' '}
              <strong className="text-foreground">{selectedOrganizer?.name}</strong>? This will also
              delete all their events, registrations, and data. This action cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteOpen(false)}>
              Cancel
            </Button>
            <Button variant="destructive" disabled={deleting} onClick={handleConfirmDelete}>
              {deleting && <LoaderCircle aria-hidden="true" className="animate-spin" />}
              Delete organizer
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {loading ? (
        <LoaderCircle aria-label="Loading organizers" className="mx-auto my-16 size-7 animate-spin text-muted-foreground" />
      ) : (
        <>
          {organizers.length === 0 ? (
            <EmptyState
              icon={Building2}
              title="No organizers yet"
              action={<Button onClick={() => setCreateOpen(true)}>Create your first organizer</Button>}
            />
          ) : (
            <AdminCard title="Active organizers" titleSuffix={count(activeOrganizersCount)}>
              <OrganizerTable
                organizers={organizers}
                onEdit={handleEdit}
                onDelete={handleDelete}
                onToggleActive={handleToggleActive}
              />
            </AdminCard>
          )}

          <AdminCard title="Pending applications" titleSuffix={count(applicants.length)}>
            <ApplicantTable
              applicants={applicants}
              onApprove={handleApprove}
              onReject={handleReject}
              onDelete={handleDeleteApplicant}
            />
          </AdminCard>

          {rejected.length > 0 && (
            <AdminCard title="Rejected applications" titleSuffix={count(rejected.length)}>
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead className="pl-6">Organization</TableHead>
                    <TableHead className={WIDE}>Email</TableHead>
                    <TableHead className={WIDE}>Status</TableHead>
                    <TableHead className={WIDE}>Rejected</TableHead>
                    <TableHead className="pr-6 text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rejected.map((org) => (
                    <TableRow key={org.id}>
                      <TableCell className="pl-6 whitespace-normal">
                        <p className="font-medium wrap-anywhere">{org.name}</p>
                        <p className="text-[13px] wrap-anywhere text-muted-foreground">@{org.slug}</p>
                        <p className="text-[13px] wrap-anywhere text-muted-foreground @3xl:hidden">
                          {[org.contact_email, `rejected ${formatDate(org.rejected_at)}`].filter(Boolean).join(' · ')}
                        </p>
                      </TableCell>
                      <TableCell className={`${WIDE} text-muted-foreground`}>{org.contact_email || '—'}</TableCell>
                      <TableCell className={WIDE}>
                        <StatusTag status="rejected" />
                      </TableCell>
                      <TableCell className={`${WIDE} tabular-nums text-muted-foreground`}>{formatDate(org.rejected_at)}</TableCell>
                      <TableCell className="pr-1 text-right">
                        <Button variant="ghost" className="text-destructive" onClick={() => handleDelete(org)}>
                          Delete
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </AdminCard>
          )}
        </>
      )}
    </div>
  )
}
