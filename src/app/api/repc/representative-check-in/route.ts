import { NextResponse } from 'next/server'
import { getDjangoConfig } from '@/lib/django'
import {
  REPC_PROOF_MAX_BYTES,
  normalizeRepcCheckInResult,
  normalizeRepresentativePhone,
  validateRepresentative,
  type RepcCheckInRpcRow,
} from '@/lib/repc'
import {
  actorEventId,
  bibFromField,
  callRepcCheckIn,
  callRepcPreview,
  linkErrorResponse,
  linkStatusFromRpcError,
  resolveRepcActor,
  resolveRepcTarget,
} from '@/lib/repc-server'

type ProofUpload = { face_path: string; ic_path: string; ic_number_encrypted: string | null }

const DJANGO_ERRORS: Record<number, string> = {
  413: 'A photo is too large. Retake it and try again.',
  415: 'Photos must be JPEG, PNG or WebP.',
  422: 'Enter a valid IC or passport number, or leave it empty.',
  429: 'Too many uploads for this event right now. Wait a minute and try again.',
}

function fail(message: string, status = 200) {
  return NextResponse.json({ success: false, valid: false, message }, { status })
}

function textField(form: FormData, name: string): string {
  const value = form.get(name)
  return typeof value === 'string' ? value : ''
}

function photoField(form: FormData, name: string): File | null {
  const value = form.get(name)
  return value && typeof value !== 'string' && value.size > 0 ? value : null
}

async function uploadProof(
  eventId: string,
  registrationId: string,
  face: File,
  ic: File,
  icNumber: string
): Promise<{ ok: true; upload: ProofUpload } | { ok: false; message: string; status: number }> {
  const form = new FormData()
  form.append('event_id', eventId)
  form.append('registration_id', registrationId)
  form.append('face', face, 'face.jpg')
  form.append('ic', ic, 'ic.jpg')
  if (icNumber) form.append('ic_number', icNumber)

  let response: Response
  try {
    const { djangoUrl, internalApiKey } = getDjangoConfig()
    response = await fetch(`${djangoUrl}/ai/documents/repc-proof/encrypt`, {
      method: 'POST',
      headers: { 'X-Internal-Key': internalApiKey },
      body: form,
      signal: AbortSignal.timeout(20_000),
    })
  } catch {
    return { ok: false, message: 'Photo storage is unavailable. Try again.', status: 502 }
  }
  if (!response.ok) {
    return { ok: false, message: DJANGO_ERRORS[response.status] ?? 'Could not store the photos. Try again.', status: 200 }
  }
  const data = (await response.json().catch(() => null)) as ProofUpload | null
  if (!data || typeof data.face_path !== 'string' || typeof data.ic_path !== 'string') {
    return { ok: false, message: 'Could not store the photos. Try again.', status: 502 }
  }
  return { ok: true, upload: data }
}

/** Best effort: the 099 daily purge sweeps anything this misses. */
async function deleteProof(registrationId: string, upload: ProofUpload) {
  try {
    const { djangoUrl, internalApiKey } = getDjangoConfig()
    await fetch(`${djangoUrl}/ai/documents/repc-proof/delete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Internal-Key': internalApiKey },
      body: JSON.stringify({ registration_id: registrationId, paths: [upload.face_path, upload.ic_path] }),
      signal: AbortSignal.timeout(10_000),
    })
  } catch {
    console.warn('repc proof rollback delete failed', { registrationId })
  }
}

// Representative pickup with a forwarded QR and no consent code (Track 4):
// verify QR → pre-check → encrypt + store both photos → check in with the
// stored paths → delete the photos again if the check-in did not happen.
export async function POST(request: Request) {
  const resolved = await resolveRepcActor(request)
  if (!resolved.ok) return resolved.response
  const { actor } = resolved

  let form: FormData
  try {
    form = await request.formData()
  } catch {
    return fail('Send the form as multipart/form-data', 400)
  }

  const qrPayload = textField(form, 'qr_payload')
  const bibNumber = bibFromField(textField(form, 'bib_number'))
  const eventId = actorEventId(actor, textField(form, 'event_id'))
  if ((!qrPayload && !bibNumber) || !eventId) return fail('Missing QR payload or event ID', 400)

  const input = {
    name: textField(form, 'name'),
    phone: textField(form, 'phone'),
    icNumber: textField(form, 'ic_number'),
  }
  const face = photoField(form, 'face')
  const ic = photoField(form, 'ic')
  const invalid = validateRepresentative(input, { face, ic })
  if (invalid) return fail(invalid, 400)
  if (!face || !ic) return fail('Take both photos', 400)
  if (face.size > REPC_PROOF_MAX_BYTES || ic.size > REPC_PROOF_MAX_BYTES) {
    return fail('A photo is too large. Retake it and try again.', 413)
  }

  const verified = await resolveRepcTarget(actor, eventId, { qrPayload, bibNumber })
  if (!verified.ok) return fail(verified.message, verified.status)

  // Pre-check so photos are never stored for a kit that is already gone.
  const preview = await callRepcPreview(actor, { eventId, runnerId: verified.runnerId, bibNumber: verified.bibNumber })
  if (preview.error) {
    const linkStatus = linkStatusFromRpcError(preview.error)
    if (linkStatus) return linkErrorResponse(linkStatus)
    return fail('Could not look up this runner')
  }
  const row = ((preview.data as { success: boolean; message: string; registration_id: string | null; already_checked_in: boolean }[] | null)?.[0] ?? null)
  if (!row?.success || !row.registration_id) return fail(row?.message ?? 'Registration not found')
  if (row.already_checked_in) return fail('This race kit has already been collected')

  const uploaded = await uploadProof(eventId, row.registration_id, face, ic, input.icNumber.replace(/\s/g, ''))
  if (!uploaded.ok) return fail(uploaded.message, uploaded.status)
  const { upload } = uploaded

  const { data, error } = await callRepcCheckIn(actor, {
    eventId,
    runnerId: verified.runnerId,
    bibNumber: verified.bibNumber,
    method: 'proxy_qr_proof',
    representative: {
      name: input.name.trim(),
      phone: normalizeRepresentativePhone(input.phone),
      photo_path: upload.face_path,
      ic_photo_path: upload.ic_path,
      ic_encrypted: upload.ic_number_encrypted,
    },
    staffName: textField(form, 'staff_name').trim().slice(0, 60) || null,
  })

  if (error) {
    await deleteProof(row.registration_id, upload)
    const linkStatus = linkStatusFromRpcError(error)
    if (linkStatus) return linkErrorResponse(linkStatus)
    console.error('repc representative check-in RPC error:', { message: error.message, eventId })
    return fail(error.message)
  }

  const result = normalizeRepcCheckInResult(((data as RepcCheckInRpcRow[] | null)?.[0] ?? null))
  if (!result.success || result.alreadyCheckedIn) {
    await deleteProof(row.registration_id, upload)
  }

  return NextResponse.json({
    success: result.success && !result.alreadyCheckedIn,
    valid: result.success,
    message: result.alreadyCheckedIn ? 'This race kit has already been collected' : result.message,
    registration_id: result.registrationId,
    already_checked_in: result.alreadyCheckedIn,
    runner: {
      name: result.runnerName ?? 'Unknown',
      bib: result.bibNumber ?? '',
      shirt_size: result.shirtSize,
      remaining_qty: result.remainingQty,
    },
    merch: result.merch ?? null,
    representative: { name: input.name.trim() },
  })
}
