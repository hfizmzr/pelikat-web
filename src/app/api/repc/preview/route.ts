import { NextResponse } from 'next/server'
import type { RepcMethod } from '@/lib/repc'
import {
  actorEventId,
  bibFromField,
  callRepcPreview,
  linkErrorResponse,
  linkStatusFromRpcError,
  resolveRepcActor,
  resolveRepcTarget,
} from '@/lib/repc-server'

type PreviewRow = {
  success: boolean | null
  message: string | null
  registration_id: string | null
  runner_name: string | null
  bib_number: string | null
  shirt_size: string | null
  already_checked_in: boolean | null
  collection_method: RepcMethod | null
  collected_at: string | null
  pending_merch: number | null
}

// Verify a scanned QR (or, for organizers, look up a typed BIB) and show who it belongs to, without checking in.
// Staff then confirm (self) or switch to representative mode.
export async function POST(request: Request) {
  const resolved = await resolveRepcActor(request)
  if (!resolved.ok) return resolved.response
  const { actor } = resolved

  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
  const qrPayload = typeof body.qr_payload === 'string' ? body.qr_payload : ''
  const bibNumber = bibFromField(body.bib_number)
  const eventId = actorEventId(actor, typeof body.event_id === 'string' ? body.event_id : '')
  if ((!qrPayload && !bibNumber) || !eventId) {
    return NextResponse.json({ success: false, message: 'Missing QR payload or event ID' }, { status: 400 })
  }

  const verified = await resolveRepcTarget(actor, eventId, { qrPayload, bibNumber })
  if (!verified.ok) {
    return NextResponse.json({ success: false, message: verified.message }, { status: verified.status })
  }

  const { data, error } = await callRepcPreview(actor, {
    eventId,
    runnerId: verified.runnerId,
    bibNumber: verified.bibNumber,
  })
  if (error) {
    const linkStatus = linkStatusFromRpcError(error)
    if (linkStatus) return linkErrorResponse(linkStatus)
    console.error('repc_preview_check_in RPC error:', error.message)
    return NextResponse.json({ success: false, message: 'Could not look up this runner' })
  }

  const row = ((data as PreviewRow[] | null)?.[0] ?? null)
  if (!row?.success) {
    return NextResponse.json({ success: false, message: row?.message ?? 'Registration not found' })
  }

  return NextResponse.json({
    success: true,
    preview: {
      qrPayload: qrPayload || null,
      runnerName: row.runner_name ?? 'Unknown runner',
      bibNumber: row.bib_number ?? verified.bibNumber,
      shirtSize: row.shirt_size,
      alreadyCheckedIn: Boolean(row.already_checked_in),
      collectionMethod: row.collection_method,
      collectedAt: row.collected_at,
      pendingMerch: row.pending_merch ?? 0,
    },
  })
}
