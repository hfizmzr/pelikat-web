'use client'

import { use, useMemo } from 'react'
import { checkInRegistrationByBib } from '@/components/events/actions'
import { RepcScanner } from '@/components/repc/repc-scanner'
import { ScannerLinksDialog } from '@/components/repc/scanner-links-dialog'

export default function OrganizerCheckinPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const { id: eventId } = use(params)
  const context = useMemo(() => ({ eventId }), [eventId])

  return (
    <div className="space-y-6 px-4 sm:px-6 py-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-3xl font-medium tracking-tight">Check-in dashboard</h1>
          <p className="text-muted-foreground">Scan QR codes to check in runners</p>
        </div>
        <ScannerLinksDialog eventId={eventId} />
      </div>

      <RepcScanner context={context} manualSearch={(bib) => checkInRegistrationByBib(eventId, bib)} />
    </div>
  )
}
