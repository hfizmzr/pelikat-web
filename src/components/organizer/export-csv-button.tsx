'use client'

import { Download } from "lucide-react"
import { Button } from '@/components/ui/button'
import { rowsToCsv } from '@/lib/utils'

/**
 * Real CSV download button for server-rendered organizer pages (audit #8 —
 * the admin side's exportRegistrationsToCSV pattern, extracted so server
 * pages can pass serializable rows instead of wiring handlers). Also used by
 * the runner directory's Export CSV and the financial page's Export Report.
 *
 * No spinner state: the blob construction is synchronous, so an
 * exporting/disabled state could never paint before the click handler
 * returns (removed as dead code).
 */
export function ExportCsvButton({
  filename,
  headers,
  rows,
  children,
}: {
  filename: string
  headers: readonly string[]
  rows: readonly (readonly unknown[])[]
  children?: React.ReactNode
}) {
  const handleExport = () => {
    const csv = rowsToCsv(headers, rows)
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = filename
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <Button variant="outline" onClick={handleExport}>
      <Download className="size-4" />
      {children}
    </Button>
  )
}
