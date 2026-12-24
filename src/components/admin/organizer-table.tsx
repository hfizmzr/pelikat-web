'use client'

import { useState, useMemo, useCallback } from 'react'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Download, MoreHorizontal, Pencil, Search, Trash2, UserCog } from "lucide-react"
import { Button } from '@/components/ui/button'
import { StatusTag } from '@/components/ui/status-tag'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { rowsToCsv } from '@/lib/utils'
import { WIDE } from './admin-card'
import { Initials, ITEMS_PER_PAGE, TableSortHeader, TablePagination } from './table-shared'
import type { Organizer } from './types'

// ─── CSV export helper ────────────────────────────────────────────────────────
function exportOrganizersCSV(organizers: Organizer[]) {
  const headers = ['Name', 'Slug', 'Email', 'Active', 'Created']
  const rows = organizers.map((o) => [
    o.name,
    o.slug,
    o.contact_email || '',
    o.is_active ? 'Yes' : 'No',
    new Date(o.created_at).toLocaleDateString('en-MY', { day: 'numeric', month: 'short', year: 'numeric' }),
  ])

  const csv = rowsToCsv(headers, rows)
  const blob = new Blob([csv], { type: 'text/csv' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `organizers-${new Date().toISOString().slice(0, 10)}.csv`
  a.click()
  URL.revokeObjectURL(url)
}

interface OrganizerTableProps {
  organizers: Organizer[]
  onEdit: (organizer: Organizer) => void
  onDelete: (organizer: Organizer) => void
  onToggleActive: (organizer: Organizer) => void
}

type SortKey = 'name' | 'slug' | 'contact_email' | 'is_active' | 'created_at'
type SortDirection = 'asc' | 'desc'
type StatusFilter = 'all' | 'active' | 'inactive'

export function OrganizerTable({
  organizers,
  onEdit,
  onDelete,
  onToggleActive,
}: OrganizerTableProps) {
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
  const [sortKey, setSortKey] = useState<SortKey>('created_at')
  const [sortDirection, setSortDirection] = useState<SortDirection>('desc')
  const [currentPage, setCurrentPage] = useState(1)

  const filteredOrganizers = useMemo(() => {
    const filtered = organizers.filter((org) => {
      const searchLower = search.toLowerCase()
      const matchesSearch =
        !search ||
        org.name.toLowerCase().includes(searchLower) ||
        org.slug.toLowerCase().includes(searchLower) ||
        (org.contact_email && org.contact_email.toLowerCase().includes(searchLower))

      let matchesStatus = true
      if (statusFilter === 'active') {
        matchesStatus = org.is_active
      } else if (statusFilter === 'inactive') {
        matchesStatus = !org.is_active
      }

      return matchesSearch && matchesStatus
    })

    filtered.sort((a, b) => {
      let aVal: string | boolean | null = a[sortKey]
      let bVal: string | boolean | null = b[sortKey]

      if (aVal === null) aVal = ''
      if (bVal === null) bVal = ''

      if (typeof aVal === 'boolean') {
        return sortDirection === 'asc'
          ? Number(aVal) - Number(bVal)
          : Number(bVal) - Number(aVal)
      }

      const comparison = String(aVal).localeCompare(String(bVal))
      return sortDirection === 'asc' ? comparison : -comparison
    })

    return filtered
  }, [organizers, search, statusFilter, sortKey, sortDirection])

  const totalPages = Math.ceil(filteredOrganizers.length / ITEMS_PER_PAGE)
  const paginatedOrganizers = filteredOrganizers.slice(
    (currentPage - 1) * ITEMS_PER_PAGE,
    currentPage * ITEMS_PER_PAGE
  )

  const handleSort = useCallback(
    (key: SortKey) => {
      if (sortKey === key) {
        setSortDirection((prev) => (prev === 'asc' ? 'desc' : 'asc'))
      } else {
        setSortKey(key)
        setSortDirection('asc')
      }
      setCurrentPage(1)
    },
    [sortKey]
  )

  const sorted = (key: SortKey) => (sortKey === key ? sortDirection : undefined)
  const created = (organizer: Organizer) =>
    new Date(organizer.created_at).toLocaleDateString('en-MY', { day: 'numeric', month: 'short', year: 'numeric' })

  return (
    <>
      <div className="flex flex-wrap items-center gap-2 px-6 pb-2">
        <div className="relative min-w-56 flex-1 sm:max-w-sm">
          <Search aria-hidden="true" className="absolute top-1/2 left-4 size-[18px] -translate-y-1/2 text-muted-foreground" />
          <Input
            aria-label="Search organizers"
            placeholder="Search by name, slug or email…"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value)
              setCurrentPage(1)
            }}
            className="pl-11"
          />
        </div>

        <Select
          value={statusFilter}
          onValueChange={(value) => {
            setStatusFilter(value as StatusFilter)
            setCurrentPage(1)
          }}
        >
          <SelectTrigger aria-label="Filter by status" className="w-40">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All status</SelectItem>
            <SelectItem value="active">Active</SelectItem>
            <SelectItem value="inactive">Inactive</SelectItem>
          </SelectContent>
        </Select>

        <Button variant="outline" className="sm:ml-auto" onClick={() => exportOrganizersCSV(filteredOrganizers)}>
          <Download aria-hidden="true" />
          Export CSV
        </Button>
      </div>

      {paginatedOrganizers.length === 0 ? (
        <p className="px-6 pt-6 pb-10 text-center text-muted-foreground">No organizers match your search.</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableSortHeader label="Organization" direction={sorted('name')} onSort={() => handleSort('name')} className="pl-6" />
              <TableSortHeader label="Email" direction={sorted('contact_email')} onSort={() => handleSort('contact_email')} className={WIDE} />
              <TableSortHeader label="Status" direction={sorted('is_active')} onSort={() => handleSort('is_active')} className={WIDE} />
              <TableSortHeader label="Created" direction={sorted('created_at')} onSort={() => handleSort('created_at')} className={WIDE} />
              <TableHead className="pr-6 text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {paginatedOrganizers.map((organizer) => (
              <TableRow key={organizer.id}>
                <TableCell className="pl-6 whitespace-normal">
                  <div className="flex items-center gap-3">
                    <span className="max-sm:hidden">
                      <Initials name={organizer.name} />
                    </span>
                    <div className="min-w-0">
                      <p className="font-medium wrap-anywhere">{organizer.name}</p>
                      <p className="text-[13px] wrap-anywhere text-muted-foreground">@{organizer.slug}</p>
                      <p className="text-[13px] wrap-anywhere text-muted-foreground @3xl:hidden">
                        {[organizer.contact_email, created(organizer)].filter(Boolean).join(' · ')}
                      </p>
                      <StatusTag status={organizer.is_active ? 'active' : 'inactive'} className="mt-1.5 @3xl:hidden" />
                    </div>
                  </div>
                </TableCell>
                <TableCell className={`${WIDE} text-muted-foreground`}>{organizer.contact_email || '—'}</TableCell>
                <TableCell className={WIDE}>
                  <StatusTag status={organizer.is_active ? 'active' : 'inactive'} />
                </TableCell>
                <TableCell className={`${WIDE} tabular-nums text-muted-foreground`}>{created(organizer)}</TableCell>
                <TableCell className="pr-4">
                  <div className="flex items-center justify-end gap-1">
                    <Switch
                      aria-label="Account active"
                      checked={organizer.is_active}
                      onCheckedChange={() => onToggleActive(organizer)}
                      className="mr-1"
                    />
                    <Button asChild variant="ghost" size="icon" className="max-sm:hidden">
                      <a href="/organizer" target="_blank" rel="noopener noreferrer" title="Open organizer portal" aria-label="Open organizer portal">
                        <UserCog aria-hidden="true" className="size-5" />
                      </a>
                    </Button>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="icon" aria-label="More actions">
                          <MoreHorizontal aria-hidden="true" className="size-5" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem asChild className="sm:hidden">
                          <a href="/organizer" target="_blank" rel="noopener noreferrer">
                            <UserCog aria-hidden="true" />
                            Open organizer portal
                          </a>
                        </DropdownMenuItem>
                        <DropdownMenuItem onClick={() => onEdit(organizer)}>
                          <Pencil aria-hidden="true" />
                          Edit
                        </DropdownMenuItem>
                        <DropdownMenuItem variant="destructive" onClick={() => onDelete(organizer)}>
                          <Trash2 aria-hidden="true" />
                          Delete
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}

      <TablePagination
        rankedTotal={filteredOrganizers.length}
        total={filteredOrganizers.length}
        noun="organizers"
        currentPage={currentPage}
        totalPages={totalPages}
        onPrev={() => setCurrentPage(currentPage - 1)}
        onNext={() => setCurrentPage(currentPage + 1)}
        middle={Array.from({ length: Math.min(totalPages, 7) }, (_, j) => j + 1).map((page) => (
          <Button
            key={page}
            size="icon"
            variant={currentPage === page ? 'default' : 'ghost'}
            aria-label={`Page ${page}`}
            aria-current={currentPage === page ? 'page' : undefined}
            onClick={() => setCurrentPage(page)}
          >
            {page}
          </Button>
        ))}
      />
    </>
  )
}
