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
import { Download, MoreHorizontal, Pencil, RefreshCw, Search, Store, Trash2, UserCog } from "lucide-react"
import { rowsToCsv } from '@/lib/utils'
import { getInitials, INITIALS_COLORS, ITEMS_PER_PAGE, TableSortHeader, TablePagination } from './table-shared'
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
  loading: boolean
  onEdit: (organizer: Organizer) => void
  onDelete: (organizer: Organizer) => void
  onToggleActive: (organizer: Organizer) => void
  onAdd: () => void
}

type SortKey = 'name' | 'slug' | 'contact_email' | 'is_active' | 'created_at'
type SortDirection = 'asc' | 'desc'
type StatusFilter = 'all' | 'active' | 'inactive'

const ORG_COLORS = INITIALS_COLORS

function getAccountStatus(organizer: Organizer) {
  if (!organizer.is_active) {
    return { label: 'Inactive', color: 'text-muted-foreground bg-muted-foreground/10 border-muted-foreground/20', dot: 'bg-muted-foreground' }
  }
  return { label: 'Active', color: 'text-success bg-success/10 border-success/20', dot: 'bg-success' }
}

export function OrganizerTable({
  organizers,
  loading,
  onEdit,
  onDelete,
  onToggleActive,
  onAdd,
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

  if (loading) {
    return (
      <div className="rounded-xl bg-card border border-border/30 p-8 text-center text-muted-foreground font-inter text-[13px]">
        <RefreshCw className="text-primary size-[32px] block mb-2" />
        Loading organizers...
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-4 font-inter">
      {/* ── Filters & Search ──────────────────────────────────────────── */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center gap-3">
        <div className="relative flex-1 max-w-sm">
          <Search className="absolute left-3 top-2.5 text-muted-foreground size-[18px]" />
          <Input
            placeholder="Search by name, slug or email…"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value)
              setCurrentPage(1)
            }}
            className="pl-9 bg-card border-border/40 text-foreground placeholder:text-muted-foreground focus:ring-1 focus:ring-primary focus:border-primary rounded-lg text-[13px]"
          />
        </div>

        <Select
          value={statusFilter}
          onValueChange={(value) => {
            setStatusFilter(value as StatusFilter)
            setCurrentPage(1)
          }}
        >
          <SelectTrigger className="w-[160px] bg-card border-border/40 text-foreground text-[13px] rounded-lg focus:ring-1 focus:ring-primary">
            <SelectValue placeholder="Filter by status" />
          </SelectTrigger>
          <SelectContent className="bg-card border-border/40 text-foreground">
            <SelectItem value="all">All status</SelectItem>
            <SelectItem value="active">Active</SelectItem>
            <SelectItem value="inactive">Inactive</SelectItem>
          </SelectContent>
        </Select>

        <div className="flex items-center gap-2 ml-auto">
          <button
            onClick={() => exportOrganizersCSV(filteredOrganizers)}
            className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-card hover:bg-accent text-muted-foreground text-[13px] font-medium font-inter border border-border/30 transition-colors"
          >
            <Download className="size-[18px] text-primary" />
            Export CSV
          </button>
          <button
            onClick={onAdd}
            className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-primary hover:opacity-90 text-primary-foreground hover:text-white text-[13px] font-medium transition-[color,background-color,border-color,opacity] font-inter"
          >
            <Store className="size-[18px]" />
            Add organizer
          </button>
        </div>
      </div>

      {/* ── Table ────────────────────────────────────────────────────── */}
      <div className="rounded-xl bg-card border border-border/30 overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-border/30">
              <TableSortHeader label="Organization" onSort={() => handleSort("name")} />
              <TableSortHeader label="Slug" onSort={() => handleSort("slug")} className="hidden md:table-cell" />
              <TableSortHeader label="Email" onSort={() => handleSort("contact_email")} />
              <TableSortHeader label="Status" onSort={() => handleSort("is_active")} />
              <TableSortHeader label="Created" onSort={() => handleSort("created_at")} className="hidden md:table-cell" />
              <th className="py-3 px-4 text-right">
                <span className="text-[11px] font-medium text-muted-foreground">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-accent/30 text-[13px]">
            {paginatedOrganizers.length === 0 ? (
              <tr>
                <td colSpan={6} className="py-12 text-center text-muted-foreground">
                  No organizers match your search.
                </td>
              </tr>
            ) : (
              paginatedOrganizers.map((organizer, i) => {
                const status = getAccountStatus(organizer)
                const color = ORG_COLORS[(i + (currentPage - 1) * ITEMS_PER_PAGE) % ORG_COLORS.length]
                const initials = getInitials(organizer.name)

                return (
                  <tr key={organizer.id} className="hover:bg-card/60 transition-colors">
                    <td className="py-4 px-4">
                      <div className="flex items-center gap-3">
                        <div
                          className={`w-9 h-9 rounded-lg ${color.bg} flex items-center justify-center ${color.text} font-medium text-[12px] shrink-0 font-jakarta`}
                        >
                          {initials}
                        </div>
                        <span className="text-foreground font-medium font-jakarta">{organizer.name}</span>
                      </div>
                    </td>

                    <td className="py-4 px-4 hidden md:table-cell">
                      <span className="text-muted-foreground font-mono text-[12px]">@{organizer.slug}</span>
                    </td>

                    <td className="py-4 px-4">
                      <span className="block truncate text-muted-foreground">{organizer.contact_email || '—'}</span>
                    </td>

                    <td className="py-4 px-4">
                      <div className="flex items-center gap-2">
                        <Switch
                          checked={organizer.is_active}
                          onCheckedChange={() => onToggleActive(organizer)}
                          className="data-[state=checked]:bg-primary"
                        />
                        <span
                          className={`px-2.5 py-0.5 rounded-full text-[11px] font-medium inline-flex items-center gap-1.5 border ${status.color}`}
                        >
                          <span className={`w-1.5 h-1.5 rounded-full ${status.dot}`} />
                          {status.label}
                        </span>
                      </div>
                    </td>

                    <td className="py-4 px-4 hidden md:table-cell">
                      <span className="text-muted-foreground font-mono text-[12px]">
                        {new Date(organizer.created_at).toLocaleDateString('en-MY', { day: 'numeric', month: 'short', year: 'numeric' })}
                      </span>
                    </td>

                    <td className="py-4 px-4 text-right">
                      <div className="flex items-center justify-end gap-1.5">
                        <a
                          href={`/organizer`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="p-1.5 rounded-lg bg-primary/10 hover:bg-primary/20 text-primary transition-[color,background-color,border-color,opacity] border border-primary/20"
                          title={`Open ${organizer.name} organizer portal`}
                        >
                          <UserCog className="size-[18px]" />
                        </a>

                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <button className="p-1.5 rounded-lg bg-card hover:bg-accent text-muted-foreground hover:text-foreground transition-[color,background-color,border-color,opacity] border border-border/30">
                              <MoreHorizontal className="size-[18px]" />
                            </button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent
                            align="end"
                            className="bg-card border border-border/40 text-foreground rounded-lg"
                          >
                            <DropdownMenuItem
                              className="hover:bg-accent cursor-pointer text-[13px] focus:bg-accent focus:text-primary"
                              onClick={() => onEdit(organizer)}
                            >
                              <Pencil className="size-[16px] mr-2 text-primary" />
                              Edit
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              className="text-destructive hover:bg-destructive/15 cursor-pointer text-[13px] focus:bg-destructive/15 focus:text-destructive"
                              onClick={() => onDelete(organizer)}
                            >
                              <Trash2 className="size-[16px] mr-2" />
                              Delete
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </div>
                    </td>
                  </tr>
                )
              })
            )}
          </tbody>
        </table>
      </div>

      {/* ── Pagination ────────────────────────────────────────────────── */}
      <TablePagination
        rankedTotal={filteredOrganizers.length}
        total={filteredOrganizers.length}
        noun="organizers"
        currentPage={currentPage}
        totalPages={totalPages}
        onPrev={() => setCurrentPage(currentPage - 1)}
        onNext={() => setCurrentPage(currentPage + 1)}
        middle={
          Array.from({ length: Math.min(totalPages, 7) }, (_, j) => {
            const page = j + 1
            return (
              <button
                key={page}
                className={`px-3 py-1.5 rounded-lg text-[12px] transition-colors font-inter ${
                  currentPage === page
                    ? 'bg-primary text-primary-foreground font-medium'
                    : 'bg-card hover:bg-accent text-muted-foreground border border-border/30'
                }`}
                onClick={() => setCurrentPage(page)}
              >
                {page}
              </button>
            )
          })
        }
      />
    </div>
  )
}
