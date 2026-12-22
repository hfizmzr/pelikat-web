'use client'

import { useCallback, useMemo } from 'react'
import { useRouter } from 'next/navigation'
import { RepcScanner } from '@/components/repc/repc-scanner'

/** The scanner for an organizer session: QR scans and BIB search. */
export function OrganizerCheckin({ eventId }: { eventId: string }) {
  const router = useRouter()
  // Stable across the refresh below, so the scanner keeps its state.
  const context = useMemo(() => ({ eventId }), [eventId])
  // Re-read the shirt counts above the scanner after each new collection.
  const onCheckedIn = useCallback(() => router.refresh(), [router])

  return <RepcScanner context={context} bibSearch onCheckedIn={onCheckedIn} />
}
