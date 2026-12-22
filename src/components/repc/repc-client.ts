'use client'

import {
  REPC_SCANNER_TOKEN_HEADER,
  type MerchHandover,
  type RepcLinkStatus,
  type RepcPreview,
  type RepcTarget,
  type RepresentativeInput,
} from '@/lib/repc'

/** Who the browser is scanning as: an organizer session, or a scanner link. */
export type RepcClientContext = {
  eventId: string | null
  scannerToken?: string | null
  staffName?: string | null
}

export type RepcScanOutcome = {
  success: boolean
  message: string
  alreadyCheckedIn: boolean
  runner?: { name: string; bib: string; shirtSize: string | null; remainingQty: number | null }
  merch: MerchHandover | null
  collectorName?: string
  representativeName?: string
}

export type RepcCallResult<T> =
  | { kind: 'ok'; value: T }
  | { kind: 'link'; status: Exclude<RepcLinkStatus, 'valid'>; message: string }
  | { kind: 'error'; message: string }

type CheckInBody = {
  success?: boolean
  message?: string
  already_checked_in?: boolean
  runner?: { name?: string; bib?: string; shirt_size?: string | null; remaining_qty?: number | null } | null
  merch?: MerchHandover | null
  collector?: { name?: string } | null
  representative?: { name?: string } | null
  link_status?: Exclude<RepcLinkStatus, 'valid'>
  preview?: RepcPreview
}

export function outcomeFromBody(body: CheckInBody): RepcScanOutcome {
  const success = Boolean(body.success)
  return {
    success,
    message: body.message || (success ? 'Checked in' : 'Could not check in'),
    alreadyCheckedIn: Boolean(body.already_checked_in),
    runner:
      body.runner?.bib
        ? {
            name: body.runner.name || 'Unknown',
            bib: body.runner.bib,
            shirtSize: body.runner.shirt_size ?? null,
            remainingQty: body.runner.remaining_qty ?? null,
          }
        : undefined,
    merch: body.merch ?? null,
    collectorName: body.collector?.name,
    representativeName: body.representative?.name,
  }
}

async function call(
  ctx: RepcClientContext,
  path: string,
  payload: Record<string, unknown> | FormData
): Promise<RepcCallResult<CheckInBody>> {
  const headers: Record<string, string> = {}
  if (ctx.scannerToken) headers[REPC_SCANNER_TOKEN_HEADER] = ctx.scannerToken

  let body: BodyInit
  if (payload instanceof FormData) {
    if (ctx.eventId) payload.set('event_id', ctx.eventId)
    if (ctx.staffName) payload.set('staff_name', ctx.staffName)
    body = payload
  } else {
    headers['Content-Type'] = 'application/json'
    body = JSON.stringify({
      ...payload,
      ...(ctx.eventId ? { event_id: ctx.eventId } : {}),
      ...(ctx.staffName ? { staff_name: ctx.staffName } : {}),
    })
  }

  let response: Response
  try {
    response = await fetch(path, { method: 'POST', headers, body, cache: 'no-store' })
  } catch {
    return { kind: 'error', message: 'Network error. Please try again.' }
  }
  const data = (await response.json().catch(() => ({}))) as CheckInBody
  if (response.status === 401 && data.link_status) {
    return { kind: 'link', status: data.link_status, message: data.message ?? 'This scanner link no longer works.' }
  }
  if (response.status === 401 || response.status === 403) {
    return { kind: 'error', message: data.message ?? 'You are not allowed to check in runners.' }
  }
  return { kind: 'ok', value: data }
}

function targetFields(target: RepcTarget): Record<string, string> {
  return 'qrPayload' in target ? { qr_payload: target.qrPayload } : { bib_number: target.bibNumber.trim() }
}

/** Look up a scanned QR or a typed BIB without checking anyone in. */
export async function previewCheckIn(ctx: RepcClientContext, target: RepcTarget): Promise<RepcCallResult<RepcPreview>> {
  const result = await call(ctx, '/api/repc/preview', targetFields(target))
  if (result.kind !== 'ok') return result
  if (!result.value.success || !result.value.preview) {
    return { kind: 'error', message: result.value.message || ('qrPayload' in target ? 'Invalid QR code' : 'Runner not found') }
  }
  return { kind: 'ok', value: result.value.preview }
}

export async function confirmSelfCheckIn(ctx: RepcClientContext, target: RepcTarget): Promise<RepcCallResult<RepcScanOutcome>> {
  const result = await call(ctx, '/api/repc/check-in', targetFields(target))
  return result.kind === 'ok' ? { kind: 'ok', value: outcomeFromBody(result.value) } : result
}

export async function consentProxyCheckIn(
  ctx: RepcClientContext,
  args: { absentBib: string; consentCode: string; collectorQrPayload: string }
): Promise<RepcCallResult<RepcScanOutcome>> {
  const result = await call(ctx, '/api/repc/proxy-check-in', {
    absent_bib_number: args.absentBib.trim(),
    consent_code: args.consentCode.trim().toUpperCase(),
    collector_qr_payload: args.collectorQrPayload,
  })
  return result.kind === 'ok' ? { kind: 'ok', value: outcomeFromBody(result.value) } : result
}

export async function representativeCheckIn(
  ctx: RepcClientContext,
  target: RepcTarget,
  input: RepresentativeInput,
  photos: { face: Blob; ic: Blob }
): Promise<RepcCallResult<RepcScanOutcome>> {
  const form = new FormData()
  for (const [name, value] of Object.entries(targetFields(target))) form.set(name, value)
  form.set('name', input.name.trim())
  form.set('phone', input.phone.trim())
  if (input.icNumber.trim()) form.set('ic_number', input.icNumber.trim())
  form.set('face', photos.face, 'face.jpg')
  form.set('ic', photos.ic, 'ic.jpg')
  const result = await call(ctx, '/api/repc/representative-check-in', form)
  return result.kind === 'ok' ? { kind: 'ok', value: outcomeFromBody(result.value) } : result
}

/**
 * Downscale a camera photo to at most `maxSide` px, re-encoded as JPEG.
 * Falls back to the original file when the browser can't decode it here.
 */
export async function downscaleImage(file: Blob, maxSide = 1600, quality = 0.85): Promise<Blob> {
  if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') return file
  try {
    const bitmap = await createImageBitmap(file)
    const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    const context = canvas.getContext('2d')
    if (!context) return file
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    bitmap.close?.()
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality))
    return blob && blob.size > 0 ? blob : file
  } catch {
    return file
  }
}
