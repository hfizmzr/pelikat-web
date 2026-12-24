'use client'

import { useState, useEffect, useCallback, Fragment } from 'react'
import { createClient } from '@/lib/supabase/client'
import { ChevronDown, Download, LoaderCircle } from "lucide-react"
import { AdminCard, WIDE } from '@/components/admin/admin-card'
import { PageHeader } from '@/components/app/page-header'
import { Button } from '@/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { AuditLogFilters, type AuditLogFilters as Filters } from '@/components/admin/audit-log-filters'

const ITEMS_PER_PAGE = 20

interface AuditLog {
  id: string
  actor_id: string | null
  actor_email: string | null
  actor_name: string | null
  action: string
  target_id: string | null
  old_data: Record<string, unknown> | null
  new_data: Record<string, unknown> | null
  metadata: Record<string, unknown> | null
  created_at: string
}

// ─── CSV export helper ────────────────────────────────────────────────────────
function exportToCSV(logs: AuditLog[]) {
  const headers = ['Timestamp', 'Actor', 'Action', 'Target ID', 'Details']
  const rows = logs.map((log) => {
    const actor = log.actor_email || (log.metadata?.table ? 'System (DB trigger)' : 'System')
    const details = log.metadata?.operation
      ? `${log.metadata.operation as string} on ${log.metadata.table as string}`
      : log.metadata
        ? JSON.stringify(log.metadata).slice(0, 80)
        : ''
    return [
      new Date(log.created_at).toISOString(),
      actor,
      log.action,
      log.target_id || '',
      details,
    ].map((v) => `"${String(v).replace(/"/g, '""')}"`)
  })

  const csv = [headers, ...rows].map((r) => r.join(',')).join('\n')
  const blob = new Blob([csv], { type: 'text/csv' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `audit-logs-${new Date().toISOString().slice(0, 10)}.csv`
  a.click()
  URL.revokeObjectURL(url)
}

export default function AdminAuditLogsPage() {
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([])

  const [loading, setLoading] = useState(true)
  const [exporting, setExporting] = useState(false)
  const [totalCount, setTotalCount] = useState(0)
  const [currentPage, setCurrentPage] = useState(1)
  const [filters, setFilters] = useState<Filters>({
    search: '',
    actionType: 'all',
    startDate: undefined,
    endDate: undefined,
  })
  const [expandedRows, setExpandedRows] = useState<Set<string>>(new Set())

  const supabase = createClient()

  const fetchLogs = useCallback(async () => {
    setLoading(true)

    let query = supabase.from('audit_log').select('*', { count: 'exact' })

    if (filters.actionType !== 'all') {
      query = query.ilike('action', `%${filters.actionType}%`)
    }
    if (filters.startDate) {
      query = query.gte('created_at', filters.startDate.toISOString())
    }
    if (filters.endDate) {
      const endOfDay = new Date(filters.endDate)
      endOfDay.setHours(23, 59, 59, 999)
      query = query.lte('created_at', endOfDay.toISOString())
    }

    query = query.order('created_at', { ascending: false })

    const from = (currentPage - 1) * ITEMS_PER_PAGE
    const to = from + ITEMS_PER_PAGE - 1
    query = query.range(from, to)

    const { data, count, error } = await query

    if (!error && data) {
      let filtered = data
      if (filters.search) {
        const searchLower = filters.search.toLowerCase()
        filtered = filtered.filter(
          (log) =>
            (log.actor_id && log.actor_id.toLowerCase().includes(searchLower)) ||
            (log.target_id && log.target_id.toLowerCase().includes(searchLower)) ||
            (log.action && log.action.toLowerCase().includes(searchLower))
        )
      }
      setAuditLogs(filtered)
      setTotalCount(count || 0)
    }

    setLoading(false)
  }, [currentPage, filters, supabase])

  useEffect(() => {
    const controller = new AbortController()
    fetchLogs()
    return () => controller.abort()
  }, [fetchLogs])

  const handleFilterChange = (newFilters: Filters) => {
    setFilters(newFilters)
    setCurrentPage(1)
  }

  const handleExport = async () => {
    setExporting(true)
    // Fetch all matching logs (no pagination) for export
    let query = supabase.from('audit_log').select('*')
    if (filters.actionType !== 'all') query = query.ilike('action', `%${filters.actionType}%`)
    if (filters.startDate) query = query.gte('created_at', filters.startDate.toISOString())
    if (filters.endDate) {
      const end = new Date(filters.endDate)
      end.setHours(23, 59, 59, 999)
      query = query.lte('created_at', end.toISOString())
    }
    query = query.order('created_at', { ascending: false }).limit(5000)
    const { data } = await query
    if (data) exportToCSV(data)
    setExporting(false)
  }

  const totalPages = Math.ceil(totalCount / ITEMS_PER_PAGE)

  const toggle = (id: string) =>
    setExpandedRows((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="Audit log"
        description={`Every recorded action. Entries cannot be changed. ${totalCount.toLocaleString()} records`}
        actions={
          <Button variant="outline" onClick={handleExport} disabled={exporting}>
            {exporting ? (
              <LoaderCircle aria-hidden="true" className="animate-spin" />
            ) : (
              <Download aria-hidden="true" />
            )}
            Export CSV
          </Button>
        }
      />

      <AdminCard
        title="Activity ledger"
        action={
          <span className="text-sm tabular-nums text-muted-foreground">
            Page {currentPage} of {totalPages || 1}
          </span>
        }
      >
        <div className="px-6 pb-2">
          <AuditLogFilters onFilterChange={handleFilterChange} />
        </div>

        {loading ? (
          <LoaderCircle aria-label="Loading audit logs" className="mx-auto my-16 size-7 animate-spin text-muted-foreground" />
        ) : auditLogs.length === 0 ? (
          <p className="px-6 pt-6 pb-10 text-center text-muted-foreground">No audit logs found.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className={`${WIDE} pl-6`}>Timestamp</TableHead>
                <TableHead className="@max-3xl:pl-6">Action</TableHead>
                <TableHead className={WIDE}>Actor</TableHead>
                <TableHead className={WIDE}>Target</TableHead>
                <TableHead className={WIDE}>Details</TableHead>
                <TableHead className="pr-6">
                  <span className="sr-only">Show data</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {auditLogs.map((log) => {
                const isExpanded = expandedRows.has(log.id)
                const actorLabel = log.actor_email
                  ? (log.actor_name || log.actor_email)
                  : (log.metadata?.table ? 'System (DB trigger)' : 'System')
                const time = new Date(log.created_at).toLocaleString()

                return (
                  <Fragment key={log.id}>
                    <TableRow className="cursor-pointer" onClick={() => toggle(log.id)}>
                      <TableCell className={`${WIDE} pl-6 tabular-nums text-muted-foreground`}>{time}</TableCell>
                      <TableCell className="whitespace-normal @max-3xl:pl-6">
                        <p className="font-medium wrap-anywhere first-letter:uppercase">{log.action?.replace(/_/g, ' ')}</p>
                        <p className="text-[13px] wrap-anywhere text-muted-foreground @3xl:hidden">{actorLabel}</p>
                        <p className="text-[13px] tabular-nums text-muted-foreground @3xl:hidden">{time}</p>
                      </TableCell>
                      <TableCell className={`${WIDE} max-w-52 truncate`} title={actorLabel}>{actorLabel}</TableCell>
                      <TableCell className={`${WIDE} font-mono text-[13px] text-muted-foreground`}>
                        {log.target_id?.slice(0, 8) || '—'}
                      </TableCell>
                      <TableCell className={`${WIDE} max-w-44 truncate text-muted-foreground`}>
                        {log.metadata?.operation
                          ? `${log.metadata.operation as string} on ${log.metadata.table as string}`
                          : log.metadata
                            ? JSON.stringify(log.metadata).slice(0, 50)
                            : '—'}
                      </TableCell>
                      <TableCell className="pr-4 text-right">
                        {/* The click reaches the row, which opens and closes it. */}
                        <Button variant="ghost" size="icon" aria-expanded={isExpanded} aria-label="Show data">
                          <ChevronDown
                            aria-hidden="true"
                            className={`size-5 transition-transform ${isExpanded ? 'rotate-180' : ''}`}
                          />
                        </Button>
                      </TableCell>
                    </TableRow>
                    {isExpanded && (
                      <TableRow className="hover:bg-transparent">
                        <TableCell colSpan={6} className="px-6 py-4 whitespace-normal">
                          {/* w-0 min-w-full: long JSON scrolls in its box and never widens the table. */}
                          <div className="flex w-0 min-w-full flex-col gap-4">
                            {(
                              [
                                ['Previous data', log.old_data],
                                ['New data', log.new_data],
                                ['Context', log.metadata],
                              ] as const
                            ).map(
                              ([label, data]) =>
                                data && (
                                  <div key={label}>
                                    <p className="mb-1.5 text-[13px] font-medium">{label}</p>
                                    <pre
                                      tabIndex={0}
                                      className="max-h-60 overflow-auto rounded-xl bg-muted p-3 font-mono text-[12px] outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
                                    >
                                      {JSON.stringify(data, null, 2)}
                                    </pre>
                                  </div>
                                ),
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                    )}
                  </Fragment>
                )
              })}
            </TableBody>
          </Table>
        )}

        {totalPages > 1 && (
          <div className="flex flex-col items-center justify-between gap-3 px-6 pb-3 sm:flex-row">
            <p className="text-sm text-muted-foreground">
              Showing{' '}
              <span className="font-medium text-foreground">
                {(currentPage - 1) * ITEMS_PER_PAGE + 1}–{Math.min(currentPage * ITEMS_PER_PAGE, totalCount)}
              </span>{' '}
              of <span className="font-medium text-foreground">{totalCount.toLocaleString()}</span> logs
            </p>
            <div className="flex items-center gap-2">
              <Button variant="outline" disabled={currentPage === 1} onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}>
                Previous
              </Button>
              <Button
                variant="outline"
                disabled={currentPage === totalPages}
                onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
              >
                Next
              </Button>
            </div>
          </div>
        )}
      </AdminCard>
    </div>
  )
}
