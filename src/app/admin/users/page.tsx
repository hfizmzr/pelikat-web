'use client'

import { useEffect, useState, useCallback } from 'react'
import { LoaderCircle, RefreshCw } from "lucide-react"
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { StatusTag } from '@/components/ui/status-tag'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { AdminCard, WIDE } from '@/components/admin/admin-card'
import { PageHeader } from '@/components/app/page-header'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { createClient } from '@/lib/supabase/client'
import { malaysiaDate } from '@/lib/event-dates'

interface AdminUser {
  id: string
  email: string
  created_at: string
  last_sign_in_at: string | null
}

export default function AdminUsersPage() {
  const [users, setUsers] = useState<AdminUser[]>([])
  const [loading, setLoading] = useState(true)
  const [selfId, setSelfId] = useState<string | null>(null)

  const [promoteEmail, setPromoteEmail] = useState('')
  const [inviteEmail, setInviteEmail] = useState('')
  const [granting, setGranting] = useState(false)

  const [revokeOpen, setRevokeOpen] = useState(false)
  const [revokeTarget, setRevokeTarget] = useState<AdminUser | null>(null)
  const [revoking, setRevoking] = useState(false)

  const fetchUsers = useCallback(async () => {
    try {
      const res = await fetch('/api/admin/users')
      const json = await res.json()
      if (json.success) {
        setUsers(json.users)
      } else {
        toast.error(json.error || 'Failed to load admin users')
      }
    } catch {
      toast.error('Network error loading admin users')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    // Async inner loader mirroring the admin organizers page effect shape
    // (first setState happens only after awaits — no cascading render).
    async function loadUsers() {
      await fetchUsers()
      const { data } = await createClient().auth.getUser()
      setSelfId(data.user?.id ?? null)
    }
    loadUsers()
  }, [fetchUsers])

  const grant = async (mode: 'promote' | 'invite') => {
    const email = (mode === 'promote' ? promoteEmail : inviteEmail).trim()
    if (!email) {
      toast.error('Enter an email first.')
      return
    }
    setGranting(true)
    try {
      const res = await fetch('/api/admin/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, mode }),
      })
      const json = await res.json()
      if (json.success) {
        toast.success(json.message || 'Admin role granted.')
        if (mode === 'promote') setPromoteEmail('')
        else setInviteEmail('')
        await fetchUsers()
      } else {
        toast.error(json.error || 'Failed to grant admin role.')
      }
    } catch {
      toast.error('Network error granting admin role.')
    } finally {
      setGranting(false)
    }
  }

  const revoke = async () => {
    if (!revokeTarget) return
    setRevoking(true)
    try {
      const res = await fetch('/api/admin/users', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: revokeTarget.id }),
      })
      const json = await res.json()
      if (json.success) {
        toast.success(`Admin role revoked for ${revokeTarget.email}.`)
        setRevokeOpen(false)
        await fetchUsers()
      } else {
        toast.error(json.error || 'Failed to revoke admin role.')
      }
    } catch {
      toast.error('Network error revoking admin role.')
    } finally {
      setRevoking(false)
    }
  }

  const fmtDate = (value: string | null) =>
    value ? malaysiaDate(value) : '—'

  const grantForms = [
    {
      mode: 'promote',
      label: 'Promote existing user',
      placeholder: 'existing-user@example.com',
      value: promoteEmail,
      setValue: setPromoteEmail,
      button: 'Promote',
      hint: 'Gives the admin role to an account that already exists.',
    },
    {
      mode: 'invite',
      label: 'Invite new admin',
      placeholder: 'new-admin@example.com',
      value: inviteEmail,
      setValue: setInviteEmail,
      button: 'Invite',
      hint: 'Creates the account with the admin role and sends an invitation email.',
    },
  ] as const

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="Admin users"
        description="Grant platform administrator access, invite new admins, and revoke roles"
        actions={
          <Button variant="outline" onClick={() => fetchUsers()}>
            <RefreshCw aria-hidden="true" />
            Refresh
          </Button>
        }
      />

      <AdminCard
        title="Grant admin access"
        note="Promote an existing runner/organizer, or invite a brand-new admin by email"
        className="pb-6"
      >
        <div className="grid gap-5 px-6 pt-2 md:grid-cols-2">
          {grantForms.map((form) => (
            <div key={form.mode} className="flex min-w-0 flex-col gap-2">
              <Label htmlFor={`${form.mode}-email`}>{form.label}</Label>
              <div className="flex gap-2">
                <Input
                  id={`${form.mode}-email`}
                  type="email"
                  placeholder={form.placeholder}
                  value={form.value}
                  onChange={(e) => form.setValue(e.target.value)}
                  className="min-w-0"
                />
                <Button disabled={granting || !form.value.trim()} onClick={() => grant(form.mode)}>
                  {granting && <LoaderCircle aria-hidden="true" className="animate-spin" />}
                  {form.button}
                </Button>
              </div>
              <p className="text-[13px] text-muted-foreground">{form.hint}</p>
            </div>
          ))}
        </div>
      </AdminCard>

      <AdminCard
        title="Current admins"
        action={<span className="text-sm tabular-nums text-muted-foreground">{users.length} admins</span>}
      >
        {loading ? (
          <div role="status" className="flex flex-col items-center gap-2 py-12 text-sm text-muted-foreground">
            <LoaderCircle aria-hidden="true" className="size-6 animate-spin" />
            Loading admin users...
          </div>
        ) : users.length === 0 ? (
          <p className="px-6 pt-4 pb-8 text-center text-muted-foreground">No admin users found</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="pl-6">Email</TableHead>
                <TableHead className={WIDE}>Created</TableHead>
                <TableHead className={WIDE}>Last sign in</TableHead>
                <TableHead className="pr-6 text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {users.map((user) => {
                const isSelf = user.id === selfId
                return (
                  <TableRow key={user.id}>
                    <TableCell className="pl-6 whitespace-normal">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium wrap-anywhere">{user.email}</span>
                        {isSelf && <StatusTag tone="primary">You</StatusTag>}
                      </div>
                      <p className="text-[13px] text-muted-foreground @3xl:hidden">
                        Created {fmtDate(user.created_at)} · last sign in {fmtDate(user.last_sign_in_at)}
                      </p>
                    </TableCell>
                    <TableCell className={`${WIDE} tabular-nums text-muted-foreground`}>{fmtDate(user.created_at)}</TableCell>
                    <TableCell className={`${WIDE} tabular-nums text-muted-foreground`}>{fmtDate(user.last_sign_in_at)}</TableCell>
                    <TableCell className="pr-1 text-right">
                      <Button
                        variant="ghost"
                        className="text-destructive"
                        disabled={isSelf || revoking}
                        title={isSelf ? 'You cannot remove your own admin role.' : undefined}
                        onClick={() => {
                          setRevokeTarget(user)
                          setRevokeOpen(true)
                        }}
                      >
                        Remove
                      </Button>
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        )}
        <p className="px-6 pb-3 text-[13px] text-muted-foreground">
          Runners never need an account tier. Revoking admin access returns an account to the standard role. Your own admin role cannot be removed here.
        </p>
      </AdminCard>

      <Dialog open={revokeOpen} onOpenChange={setRevokeOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Revoke admin role</DialogTitle>
            <DialogDescription>
              Remove admin access for <strong className="text-foreground">{revokeTarget?.email}</strong>? The account stays intact and keeps any
              organizer role. Only platform administration access is removed.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRevokeOpen(false)}>
              Cancel
            </Button>
            <Button variant="destructive" disabled={revoking} onClick={revoke}>
              {revoking && <LoaderCircle aria-hidden="true" className="animate-spin" />}
              Revoke admin role
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
