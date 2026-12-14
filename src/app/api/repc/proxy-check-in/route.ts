import { NextResponse } from 'next/server'
import {
  normalizeRepcCheckInResult,
  type RepcCheckInResult,
  type RepcCheckInRpcRow,
} from '@/lib/repc'
import {
  actorClient,
  actorEventId,
  callRepcCheckIn,
  linkErrorResponse,
  linkStatusFromRpcError,
  resolveRepcActor,
  staffNameFromBody,
  verifyRepcQr,
} from '@/lib/repc-server'

type RunnerProfile = {
  full_name: string | null
}

type RegistrationWithProfile = {
  id: string
  runner_id: string
  bib_number: string
  runner_profiles_safe: RunnerProfile[] | RunnerProfile | null
}

function getProfile(registration: RegistrationWithProfile) {
  const profile = registration.runner_profiles_safe
  return Array.isArray(profile) ? profile[0] : profile
}

function toApiResponse(result: RepcCheckInResult, collector: RegistrationWithProfile) {
  const collectorProfile = getProfile(collector)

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
    collector: {
      runner_id: collector.runner_id,
      bib: collector.bib_number,
      name: collectorProfile?.full_name ?? 'Unknown collector',
    },
  }
}

// Consent-code proxy pickup (UC07). Collector verification, consent-code use,
// the collector fields on repc_collections and the audit row all happen inside
// repc_check_in_core (migration 099), in the check-in transaction.
export async function POST(request: Request) {
  const resolved = await resolveRepcActor(request)
  if (!resolved.ok) return resolved.response
  const { actor } = resolved

  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
  const eventId = actorEventId(actor, typeof body.event_id === 'string' ? body.event_id : '')
  const absentBibNumber = typeof body.absent_bib_number === 'string' ? body.absent_bib_number.trim() : ''
  const consentCode = typeof body.consent_code === 'string' ? body.consent_code.trim().toUpperCase() : ''
  const collectorQrPayload = typeof body.collector_qr_payload === 'string' ? body.collector_qr_payload : ''

  if (!eventId || !absentBibNumber || !consentCode || !collectorQrPayload) {
    return NextResponse.json(
      { success: false, valid: false, message: 'Missing event, BIB, consent code, or collector QR' },
      { status: 400 }
    )
  }

  const verifiedCollector = await verifyRepcQr(collectorQrPayload, eventId, {
    invalid: 'Invalid collector QR code',
    otherEvent: 'Collector must be registered in the same event',
    missing: 'Collector QR is missing runner details',
    down: 'Could not verify collector QR code',
  })
  if (!verifiedCollector.ok) {
    return NextResponse.json(
      { success: false, valid: false, message: verifiedCollector.message },
      { status: verifiedCollector.status }
    )
  }

  // Scanner links read with the service role, always filtered by the token's event.
  const db = actorClient(actor)

  const { data: collectorRegistration, error: collectorError } = await db
    .from('registrations')
    .select('id, runner_id, bib_number, runner_profiles_safe(full_name)')
    .eq('event_id', eventId)
    .eq('runner_id', verifiedCollector.runnerId)
    .eq('bib_number', verifiedCollector.bibNumber)
    .maybeSingle()

  if (collectorError) {
    return NextResponse.json({ success: false, valid: false, message: collectorError.message })
  }

  if (!collectorRegistration) {
    return NextResponse.json({
      success: false,
      valid: false,
      message: 'Collector must be a registered participant in the same event',
    })
  }

  let { data: absentRegistration, error: absentError } = await db
    .from('registrations')
    .select('runner_id, bib_number')
    .eq('event_id', eventId)
    .eq('bib_number', absentBibNumber)
    .maybeSingle()

  if (!absentRegistration && !absentError) {
    const fallback = await db
      .from('registrations')
      .select('runner_id, bib_number')
      .eq('event_id', eventId)
      .ilike('bib_number', absentBibNumber)
      .maybeSingle()

    absentRegistration = fallback.data
    absentError = fallback.error
  }

  if (absentError) {
    return NextResponse.json({ success: false, valid: false, message: absentError.message })
  }

  if (!absentRegistration?.runner_id || !absentRegistration.bib_number) {
    return NextResponse.json({
      success: false,
      valid: false,
      message: 'Absent runner registration not found',
    })
  }

  if (absentRegistration.runner_id === collectorRegistration.runner_id) {
    return NextResponse.json({
      success: false,
      valid: false,
      message: 'Use normal QR check-in when the runner is collecting their own race pack',
    })
  }

  const { data, error } = await callRepcCheckIn(actor, {
    eventId,
    runnerId: absentRegistration.runner_id,
    bibNumber: absentRegistration.bib_number,
    method: 'proxy_consent',
    consentCode,
    collectorRegistrationId: collectorRegistration.id,
    staffName: staffNameFromBody(body),
  })

  if (error) {
    const linkStatus = linkStatusFromRpcError(error)
    if (linkStatus) return linkErrorResponse(linkStatus)
    console.error('repc proxy check-in RPC error:', {
      message: error.message,
      eventId,
      absentBibNumber: absentRegistration.bib_number,
      collectorBibNumber: collectorRegistration.bib_number,
    })
    return NextResponse.json({
      success: false,
      valid: false,
      message: error.message,
    })
  }

  const result = normalizeRepcCheckInResult(((data as RepcCheckInRpcRow[] | null)?.[0] ?? null))
  return NextResponse.json(toApiResponse(result, collectorRegistration as RegistrationWithProfile))
}
