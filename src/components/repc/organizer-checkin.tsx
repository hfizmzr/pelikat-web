'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { KitsCollected } from '@/components/repc/kits-collected'
import { RepcScanner } from '@/components/repc/repc-scanner'
import { ShirtStock } from '@/components/repc/shirt-stock'
import { getCheckinCounts, type CheckinCounts } from '@/lib/checkin-counts'
import { createClient } from '@/lib/supabase/client'

const POLL_MS = 30_000

/** The scanner for an organizer session (QR scans and BIB search), with live kit and shirt counts beside it. */
export function OrganizerCheckin({ eventId, initialCounts }: { eventId: string; initialCounts: CheckinCounts }) {
  const context = useMemo(() => ({ eventId }), [eventId])
  const [counts, setCounts] = useState(initialCounts)
  const latestRead = useRef(0)

  const refresh = useCallback(async () => {
    const read = ++latestRead.current
    try {
      const next = await getCheckinCounts(createClient(), eventId)
      // A slower, older read must not put an old number back.
      if (read !== latestRead.current) return
      // Keep the last good numbers through a network drop.
      setCounts((prev) => ({ kits: next.kits ?? prev.kits, stock: next.stock ?? prev.stock }))
    } catch {
      // The next read tries again.
    }
  }, [eventId])

  // Part-timers check runners in on their own phones, so keep reading while the page is on screen.
  useEffect(() => {
    const refreshIfVisible = () => {
      if (document.visibilityState === 'visible') void refresh()
    }
    const poll = window.setInterval(refreshIfVisible, POLL_MS)
    document.addEventListener('visibilitychange', refreshIfVisible)
    return () => {
      window.clearInterval(poll)
      document.removeEventListener('visibilitychange', refreshIfVisible)
    }
  }, [refresh])

  return (
    <RepcScanner context={context} bibSearch onCheckedIn={refresh}>
      {counts.kits && <KitsCollected collected={counts.kits.collected} total={counts.kits.total} />}
      <ShirtStock stock={counts.stock ?? []} />
    </RepcScanner>
  )
}
