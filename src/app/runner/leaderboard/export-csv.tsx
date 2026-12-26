'use client'
import { Download } from "lucide-react"
import { Button } from "@/components/ui/button"

export function ExportCSV({
  eventId,
  gender,
  eventType,
}: {
  eventId?: string
  gender?: string
  eventType?: string | null
}) {
  const handleExport = async () => {
    const res = await fetch('/api/leaderboard/csv', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        event_id: eventId,
        gender,
        ...(eventType === 'physical' ? { event_type: 'physical' } : {}),
      }),
    })

    if (!res.ok) return

    const blob = await res.blob()
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `leaderboard-${new Date().toISOString().slice(0, 10)}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <Button variant="ghost" size="icon" onClick={handleExport} aria-label="Export CSV" title="Export CSV">
      <Download className="size-5" />
    </Button>
  )
}
