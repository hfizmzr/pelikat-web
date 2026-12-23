'use client'

import { useState, useEffect } from 'react'
import { createClient } from '@/lib/supabase/client'
import { Building2, Loader2, Plus, Store, Trash2, UserPlus, UserX } from "lucide-react"
import {
  Dialog,
  DialogContent,
  DialogDescription,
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
    <div className="flex flex-col gap-8 font-inter text-foreground">
      {/* ── Page Header ─────────────────────────────────────── */}
      <div className="flex flex-col lg:flex-row items-start lg:items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-[28px] leading-9 font-medium text-foreground">
            Organizers
          </h1>
          <p className="text-[13px] text-muted-foreground font-inter">
            Organizer accounts and new applications
          </p>
        </div>
      </div>

      <OrganizerFormDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        onSuccess={handleCreate}
        trigger={
          <button
            className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-primary hover:opacity-90 text-primary-foreground hover:text-white text-[13px] font-medium transition-[color,background-color,border-color,opacity] font-inter"
          >
            <Store className="size-[18px]" />
            Add organizer
          </button>
        }
      />

      <OrganizerFormDialog
        organizer={selectedOrganizer}
        open={editOpen}
        onOpenChange={setEditOpen}
        onSuccess={handleUpdate}
      />

      {/* Delete Confirmation Dialog */}
      <Dialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <DialogContent className="bg-card border border-border/40 text-foreground rounded-xl">
          <DialogHeader>
            <DialogTitle className="font-jakarta text-[18px] text-foreground flex items-center gap-2">
              <Trash2 className="size-[20px] text-destructive" />
              Delete organizer
            </DialogTitle>
            <DialogDescription className="text-muted-foreground font-inter text-[13px]">
              Are you sure you want to delete{' '}
              <strong className="text-foreground">{selectedOrganizer?.name}</strong>? This will also
              delete all their events, registrations, and data. This action cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <div className="flex justify-end gap-2 mt-2">
            <button
              className="px-4 py-2 rounded-lg bg-accent hover:bg-accent text-foreground text-[13px] font-medium font-inter transition-colors border border-border/30"
              onClick={() => setDeleteOpen(false)}
            >
              Cancel
            </button>
            <button
              className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-destructive/15 hover:bg-destructive/35 text-destructive text-[13px] font-medium font-inter transition-colors border border-destructive/30 dark:border-destructive/20 disabled:opacity-50"
              disabled={deleting}
              onClick={handleConfirmDelete}
            >
              {deleting && <Loader2 className="h-4 w-4 animate-spin" />}
              <Trash2 className="size-[18px]" />
              Delete organizer
            </button>
          </div>
        </DialogContent>
      </Dialog>

      {/* ── Active Organizers Section ─────────────────────── */}
      <div className="flex flex-col gap-4">
        <div className="flex items-center gap-2">
          <Building2 className="size-[20px] text-primary" />
          <h2 className="font-jakarta font-medium text-[18px] text-foreground">
            Active organizers
          </h2>
          <span className="font-mono text-[13px] tabular-nums text-muted-foreground">
            {activeOrganizersCount}
          </span>
        </div>

        {loading ? (
          <div className="flex items-center justify-center py-12 text-muted-foreground">
            <Loader2 className="h-7 w-7 animate-spin text-primary" />
          </div>
        ) : (
          <OrganizerTable
            organizers={organizers}
            loading={loading}
            onEdit={handleEdit}
            onDelete={handleDelete}
            onToggleActive={handleToggleActive}
            onAdd={() => setCreateOpen(true)}
          />
        )}

        {!loading && organizers.length === 0 && (
          <div className="rounded-xl bg-card border border-border/30 flex flex-col items-center justify-center py-12 gap-3">
            <Building2 className="size-[40px] text-muted-foreground" />
            <p className="text-muted-foreground font-inter text-[13px]">No organizers yet</p>
            <button
              className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-card hover:bg-accent text-primary text-[13px] font-medium font-inter border border-border/30 transition-colors"
              onClick={() => setCreateOpen(true)}
            >
              <Plus className="size-[18px]" />
              Create your first organizer
            </button>
          </div>
        )}
      </div>

      {/* ── Pending Applications Section ─────────────────── */}
      <div className="flex flex-col gap-4">
        <div className="flex items-center gap-2">
          <UserPlus className="size-[20px] text-primary" />
          <h2 className="font-jakarta font-medium text-[18px] text-foreground">
            Pending applications
          </h2>
          <span className="font-mono text-[13px] tabular-nums text-muted-foreground">
            {applicants.length}
          </span>
        </div>

        <ApplicantTable
          applicants={applicants}
          loading={loading}
          onApprove={handleApprove}
          onReject={handleReject}
          onDelete={handleDeleteApplicant}
        />
      </div>

      {/* ── Rejected Applications Section ────────────────── */}
      {!loading && rejected.length > 0 && (
        <div className="flex flex-col gap-4">
          <div className="flex items-center gap-2">
            <UserX className="size-[20px] text-destructive" />
            <h2 className="font-jakarta font-medium text-[18px] text-foreground">
              Rejected applications
            </h2>
            <span className="font-mono text-[13px] tabular-nums text-muted-foreground">
              {rejected.length}
            </span>
          </div>

          <div className="rounded-xl bg-card border border-border/30 overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-border/30 text-[11px] font-medium text-muted-foreground">
                  <th className="py-3 px-4">Organization</th>
                  <th className="py-3 px-4 hidden md:table-cell">Slug</th>
                  <th className="py-3 px-4">Email</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 hidden md:table-cell">Rejected</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-accent/30 text-[13px]">
                {rejected.map((org) => (
                  <tr key={org.id} className="hover:bg-card/60 transition-colors">
                    <td className="py-4 px-4 font-medium font-jakarta text-foreground">
                      {org.name}
                    </td>
                    <td className="py-4 px-4 hidden md:table-cell font-mono text-[12px] text-muted-foreground">
                      @{org.slug}
                    </td>
                    <td className="py-4 px-4 text-muted-foreground">
                      {org.contact_email || '—'}
                    </td>
                    <td className="py-4 px-4">
                      <span className="px-2.5 py-0.5 rounded-full bg-destructive/10 text-destructive text-[11px] font-medium inline-flex items-center gap-1.5 border border-destructive/20">
                        <span className="w-1.5 h-1.5 rounded-full bg-destructive" />
                        Rejected
                      </span>
                    </td>
                    <td className="py-4 px-4 hidden md:table-cell font-mono text-[12px] text-muted-foreground">
                      {org.rejected_at
                        ? new Date(org.rejected_at).toLocaleDateString('en-MY', {
                            timeZone: 'Asia/Kuala_Lumpur',
                            day: 'numeric',
                            month: 'short',
                            year: 'numeric',
                          })
                        : '—'}
                    </td>
                    <td className="py-4 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => handleDelete(org)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-destructive/10 hover:bg-destructive/20 text-destructive text-[12px] font-medium border border-destructive/20 transition-colors"
                      >
                        <Trash2 className="size-[14px]" />
                        Delete
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  )
}
