'use client'
import { Download } from "lucide-react"
import { Button } from "@/components/ui/button"
import { malaysiaToday } from "@/lib/event-dates"

export function ExportCSV({
  eventId,
  gender,
  categoryId,
  eventType,
}: {
  eventId?: string
  gender?: string
  categoryId?: string
  eventType?: string | null
}) {
  const handleExport = async () => {
    const res = await fetch('/api/leaderboard/csv', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        event_id: eventId,
        gender,
        ...(categoryId && categoryId !== 'all' ? { category_id: categoryId } : {}),
        ...(eventType === 'physical' || eventType === 'all' ? { event_type: eventType } : {}),
      }),
    })

    if (!res.ok) return

    const blob = await res.blob()
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `leaderboard-${malaysiaToday()}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <Button variant="ghost" size="icon" onClick={handleExport} aria-label="Export CSV" title="Export CSV">
      <Download className="size-5" />
    </Button>
  )
}
