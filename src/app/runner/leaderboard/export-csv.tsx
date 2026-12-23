'use client'
import { Download } from "lucide-react"

export function ExportCSV({
  eventId,
  gender,
}: {
  eventId?: string
  gender?: string
}) {
  const handleExport = async () => {
    const res = await fetch('/api/leaderboard/csv', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ event_id: eventId, gender }),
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
    <button
      onClick={handleExport}
      className="py-2.5 px-3 rounded-xl bg-accent border border-border text-accent-foreground text-[13px] font-medium flex items-center gap-1.5 active:scale-[0.98] transition-transform shrink-0"
    >
      <Download className="size-[18px]" />
      <span className="hidden sm:inline">Export</span>
    </button>
  )
}
