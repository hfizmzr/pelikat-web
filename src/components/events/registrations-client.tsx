'use client'

import { StatusTag, roleLabel } from '@/components/ui/status-tag'
import { useState, useMemo, type ReactNode } from 'react'
import { PageHeader } from '@/components/app/page-header'
import { StatTile } from '@/components/app/stat-tile'
import { Card, CardDescription, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Search, Download } from 'lucide-react'
import { rowsToCsv } from '@/lib/utils'

// Matches the rows shape passed to the (previously server-side) CSV export.
function registrationsToCsv(
  registrations: {
    bib_number: string | null
    checked_in: boolean
    payment_status: string
    guest_name: string | null
    guest_phone: string | null
    registration_role: string
    runner_profiles: { full_name: string; phone: string } | null
    race_categories: { name: string } | null
  }[]
) {
  const headers = ['BIB', 'Name', 'Role', 'Category', 'Phone', 'Payment', 'Checked In']
  const rows = registrations.map((reg) => [
    reg.bib_number ?? '',
    reg.guest_name || reg.runner_profiles?.full_name || '',
    reg.registration_role,
    reg.race_categories?.name || '',
    reg.guest_phone || reg.runner_profiles?.phone || '',
    reg.payment_status,
    reg.checked_in ? 'Yes' : 'No',
  ])

  return rowsToCsv(headers, rows)
}

type Registration = {
  id: string
  bib_number: string | null
  checked_in: boolean
  payment_status: string
  guest_name: string | null
  guest_phone: string | null
  registration_role: string
  runner_profiles: { full_name: string; phone: string } | null
  race_categories: { name: string } | null
}

export function RegistrationsClient({
  eventId,
  eventName,
  registrations,
  stats,
  children,
}: {
  eventId: string
  eventName: string
  registrations: Registration[]
  stats: { total: number; checkedIn: number; paid: number }
  /** Shown between the numbers and the list. */
  children?: ReactNode
}) {
  const [searchQuery, setSearchQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState<'all' | 'checked_in' | 'not_checked' | 'paid' | 'pending' | 'waived'>('all')

  const filtered = useMemo(() => {
    return registrations.filter((reg) => {
      const query = searchQuery.toLowerCase()
      const matchesSearch =
        !query ||
        reg.bib_number?.toLowerCase().includes(query) ||
        (reg.guest_name || reg.runner_profiles?.full_name || '').toLowerCase().includes(query) ||
        (reg.race_categories?.name || '').toLowerCase().includes(query) ||
        (reg.guest_phone || reg.runner_profiles?.phone || '').includes(query)

      const matchesFilter =
        statusFilter === 'all' ||
        (statusFilter === 'checked_in' && reg.checked_in) ||
        (statusFilter === 'not_checked' && !reg.checked_in) ||
        (statusFilter === 'paid' && reg.payment_status === 'paid') ||
        (statusFilter === 'pending' && reg.payment_status === 'pending') ||
        (statusFilter === 'waived' && reg.payment_status === 'waived')

      return matchesSearch && matchesFilter
    })
  }, [registrations, searchQuery, statusFilter])

  const handleExport = async () => {
    const csv = registrationsToCsv(filtered)
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
    const link = document.createElement('a')
    link.href = URL.createObjectURL(blob)
    link.download = `${eventName.replace(/\s+/g, '-')}-registrations.csv`
    link.click()
    URL.revokeObjectURL(link.href)
  }

  return (
    <>
      <PageHeader
        back={{ href: `/organizer/events/${eventId}`, label: `Back to ${eventName}` }}
        title="Registrations"
        description={`All registrations for ${eventName}`}
        actions={
          <Button variant="outline" onClick={handleExport}>
            <Download />
            Export CSV
          </Button>
        }
      />

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <StatTile label="Total registrations" value={stats.total.toLocaleString()} className="max-sm:col-span-2" />
        <StatTile label="Checked in" value={stats.checkedIn.toLocaleString()} />
        <StatTile label="Confirmed" value={stats.paid.toLocaleString()} />
      </div>

      {children}

      <Card className="@container gap-3 pt-5 pb-2">
        <div className="flex flex-col gap-3 px-6 @3xl:flex-row @3xl:items-end @3xl:justify-between">
          <div className="flex flex-col gap-1">
            <CardTitle className="text-lg leading-snug">All registrations</CardTitle>
            <CardDescription>Complete list of registered runners</CardDescription>
          </div>
          <div className="flex flex-wrap gap-2">
            <div className="relative min-w-52 flex-1 @3xl:w-72">
              <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                aria-label="Search registrations"
                placeholder="Search BIB, name, category..."
                className="pl-10"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </div>
            <Select value={statusFilter} onValueChange={(v) => setStatusFilter(v as typeof statusFilter)}>
              <SelectTrigger aria-label="Status" className="w-40 max-sm:grow">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All</SelectItem>
                <SelectItem value="checked_in">Checked in</SelectItem>
                <SelectItem value="not_checked">Not checked</SelectItem>
                <SelectItem value="paid">Paid</SelectItem>
                <SelectItem value="pending">Pending</SelectItem>
                <SelectItem value="waived">Waived</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
        {filtered.length > 0 ? (
          // Columns that do not fit fold into the name cell instead of scrolling sideways.
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="hidden pl-6 @2xl:table-cell">BIB</TableHead>
                <TableHead className="max-@2xl:pl-6">Name</TableHead>
                <TableHead className="hidden @2xl:table-cell">Category</TableHead>
                <TableHead className="hidden @4xl:table-cell">Phone</TableHead>
                <TableHead className="hidden @xl:table-cell">Status</TableHead>
                <TableHead className="pr-6">
                  <span className="@xl:hidden">Status</span>
                  <span className="hidden @xl:inline">Check-in</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.map((reg) => {
                const phone = reg.guest_phone || reg.runner_profiles?.phone
                return (
                  <TableRow key={reg.id}>
                    <TableCell className="hidden pl-6 tabular-nums @2xl:table-cell">{reg.bib_number || 'TBA'}</TableCell>
                    <TableCell className="whitespace-normal max-@2xl:pl-6">
                      <p className="font-medium wrap-break-word">
                        {reg.guest_name || reg.runner_profiles?.full_name || 'Unknown'}
                        {reg.registration_role !== 'runner' && (
                          <span className="ml-2 text-[13px] font-normal text-muted-foreground">{roleLabel(reg.registration_role)}</span>
                        )}
                      </p>
                      <p className="text-[13px] text-muted-foreground @2xl:hidden">
                        {reg.bib_number || 'TBA'} · {reg.race_categories?.name || '-'}
                      </p>
                      {phone && <p className="text-[13px] text-muted-foreground @4xl:hidden">{phone}</p>}
                    </TableCell>
                    <TableCell className="hidden whitespace-normal @2xl:table-cell">{reg.race_categories?.name || '-'}</TableCell>
                    <TableCell className="hidden @4xl:table-cell">{phone || '-'}</TableCell>
                    <TableCell className="hidden @xl:table-cell">
                      <StatusTag status={reg.payment_status} />
                    </TableCell>
                    <TableCell className="pr-6">
                      <div className="flex flex-col items-start gap-1.5">
                        <StatusTag status={reg.payment_status} className="@xl:hidden" />
                        <StatusTag tone={reg.checked_in ? 'success' : 'neutral'}>
                          {reg.checked_in ? 'Checked in' : 'Not yet'}
                        </StatusTag>
                      </div>
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        ) : (
          <p className="px-6 py-10 text-center text-muted-foreground">
            {searchQuery || statusFilter !== 'all'
              ? 'No registrations match your filters'
              : 'No registrations yet'}
          </p>
        )}
      </Card>
    </>
  )
}
