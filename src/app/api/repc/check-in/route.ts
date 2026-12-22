import { NextResponse } from 'next/server'
import {
  REPC_CHECK_IN_RPC,
  normalizeRepcCheckInResult,
  type RepcCheckInResult,
  type RepcCheckInRpcRow,
} from '@/lib/repc'
import {
  actorEventId,
  bibFromField,
  callRepcCheckIn,
  linkErrorResponse,
  linkStatusFromRpcError,
  resolveRepcActor,
  staffNameFromBody,
  resolveRepcTarget,
} from '@/lib/repc-server'

function toApiResponse(result: RepcCheckInResult) {
  return {
    success: result.success,
    valid: result.success,
    message: result.message,
    registration_id: result.registrationId,
    already_checked_in: result.alreadyCheckedIn,
    runner: {
      name: result.runnerName ?? 'Unknown',
      bib: result.bibNumber ?? '',
      shirt_size: result.shirtSize,
      remaining_qty: result.remainingQty,
    },
    merch: result.merch ?? null,
  }
}

// Self check-in: organizer/admin session or a part-timer scanner link.
// The audit row is written by repc_check_in_core in the same transaction.
export async function POST(request: Request) {
  const resolved = await resolveRepcActor(request)
  if (!resolved.ok) return resolved.response
  const { actor } = resolved

  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
  const qrPayload = typeof body.qr_payload === 'string' ? body.qr_payload : ''
  const bibNumber = bibFromField(body.bib_number)
  const eventId = actorEventId(actor, typeof body.event_id === 'string' ? body.event_id : '')

  if ((!qrPayload && !bibNumber) || !eventId) {
    return NextResponse.json(
      { success: false, valid: false, message: 'Missing QR payload or event ID' },
      { status: 400 }
    )
  }

  const verified = await resolveRepcTarget(actor, eventId, { qrPayload, bibNumber })
  if (!verified.ok) {
    return NextResponse.json({ success: false, valid: false, message: verified.message }, { status: verified.status })
  }

  const { data, error } = await callRepcCheckIn(actor, {
    eventId,
    runnerId: verified.runnerId,
    bibNumber: verified.bibNumber,
    method: 'self',
    staffName: staffNameFromBody(body),
  })

  if (error) {
    const linkStatus = linkStatusFromRpcError(error)
    if (linkStatus) return linkErrorResponse(linkStatus)
    console.error(`${REPC_CHECK_IN_RPC} RPC error:`, { message: error.message, eventId, runnerId: verified.runnerId, bib: verified.bibNumber })
    return NextResponse.json({ success: false, valid: false, message: error.message })
  }

  const result = normalizeRepcCheckInResult(((data as RepcCheckInRpcRow[] | null)?.[0] ?? null))
  return NextResponse.json(toApiResponse(result))
}
