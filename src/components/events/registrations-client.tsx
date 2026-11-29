'use client'

import { StatusTag, roleLabel } from '@/components/ui/status-tag'
import { useState, useMemo } from 'react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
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
  eventName,
  registrations,
  stats,
}: {
  eventName: string
  registrations: Registration[]
  stats: { total: number; checkedIn: number; paid: number }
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
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-medium tracking-tight">Registrations</h1>
          <p className="text-muted-foreground">All registrations for {eventName}</p>
        </div>
        <Button variant="outline" onClick={handleExport}>
          <Download className="mr-2 h-4 w-4" />
          Export CSV
        </Button>
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        <Card className="border-border">
          <CardHeader className="pb-2">
            <CardTitle className="text-[13px] font-normal text-muted-foreground">Total registrations</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-[28px] leading-none font-medium tabular-nums">{stats.total}</div>
          </CardContent>
        </Card>
        <Card className="border-border">
          <CardHeader className="pb-2">
            <CardTitle className="text-[13px] font-normal text-muted-foreground">Checked in</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-[28px] leading-none font-medium tabular-nums">{stats.checkedIn}</div>
          </CardContent>
        </Card>
        <Card className="border-border">
          <CardHeader className="pb-2">
            <CardTitle className="text-[13px] font-normal text-muted-foreground">Confirmed</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-[28px] leading-none font-medium tabular-nums">{stats.paid}</div>
          </CardContent>
        </Card>
      </div>

      <Card className="border-border">
        <CardHeader>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <CardTitle>All registrations</CardTitle>
              <CardDescription>Complete list of registered runners</CardDescription>
            </div>
            <div className="flex gap-2">
              <div className="relative flex-1">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input
                  placeholder="Search BIB, name, category..."
                  className="pl-9 w-full sm:w-64"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
              </div>
              <Select value={statusFilter} onValueChange={(v) => setStatusFilter(v as typeof statusFilter)}>
                <SelectTrigger size="sm" className="w-full sm:w-[180px]">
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
        </CardHeader>
        <CardContent>
          {filtered.length > 0 ? (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>BIB</TableHead>
                  <TableHead>Name</TableHead>
                  <TableHead>Category</TableHead>
                  <TableHead>Phone</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Check-in</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.map((reg) => (
                  <TableRow key={reg.id}>
                    <TableCell className="font-mono">{reg.bib_number || 'TBA'}</TableCell>
                    <TableCell className="font-medium">
                      <span className="inline-flex items-center gap-2">
                        {reg.guest_name || reg.runner_profiles?.full_name || 'Unknown'}
                        {reg.registration_role !== 'runner' && (
                          <span className="text-[12px] text-muted-foreground">{roleLabel(reg.registration_role)}</span>
                        )}
                      </span>
                    </TableCell>
                    <TableCell>{reg.race_categories?.name || '-'}</TableCell>
                    <TableCell>{reg.guest_phone || reg.runner_profiles?.phone || '-'}</TableCell>
                    <TableCell>
                      <StatusTag status={reg.payment_status} />
                    </TableCell>
                    <TableCell>
                      <StatusTag tone={reg.checked_in ? 'success' : 'neutral'}>
                        {reg.checked_in ? 'Checked in' : 'Not yet'}
                      </StatusTag>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          ) : (
            <p className="text-muted-foreground text-center py-8">
              {searchQuery || statusFilter !== 'all'
                ? 'No registrations match your filters'
                : 'No registrations yet'}
            </p>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
