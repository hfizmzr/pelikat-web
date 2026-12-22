export type RepcCheckInResult = {
  success: boolean
  message: string
  registrationId: string | null
  bibNumber: string | null
  runnerName: string | null
  shirtSize: string | null
  remainingQty: number | null
  alreadyCheckedIn: boolean
  merch?: MerchHandover | null
}

type MerchHandoverOrder = { orderNumber: string; itemCount: number }

// Merch orders handed over at this scan, and paid orders the organizer hasn't packed yet
export type MerchHandover = {
  collected: MerchHandoverOrder[]
  notPacked: MerchHandoverOrder[]
}

export type RepcCheckInRpcRow = {
  success: boolean | null
  message: string | null
  registration_id: string | null
  bib_number: string | null
  runner_name: string | null
  shirt_size: string | null
  remaining_qty: number | null
  already_checked_in: boolean | null
  // Only returned by repc_check_in_with_merch(); null when check-in failed
  merch?: { order_number: string; item_count: number; collected: boolean }[] | null
}

// REPC check-in and merch hand-over run in one transaction (migration 063), so a
// successful check-in always means the runner's `ready` orders were collected.
export const REPC_CHECK_IN_RPC = 'repc_check_in_with_merch'

export function normalizeRepcCheckInResult(row: RepcCheckInRpcRow | null): RepcCheckInResult {
  return {
    success: row?.success ?? false,
    message: row?.message ?? 'Could not complete check-in.',
    registrationId: row?.registration_id ?? null,
    bibNumber: row?.bib_number ?? null,
    runnerName: row?.runner_name ?? null,
    shirtSize: row?.shirt_size ?? null,
    remainingQty: row?.remaining_qty ?? null,
    alreadyCheckedIn: row?.already_checked_in ?? false,
    merch: row?.merch ? toMerchHandover(row.merch) : null,
  }
}

function toMerchHandover(rows: NonNullable<RepcCheckInRpcRow['merch']>): MerchHandover {
  const toOrder = (row: (typeof rows)[number]) => ({ orderNumber: row.order_number, itemCount: row.item_count })
  return {
    collected: rows.filter((row) => row.collected).map(toOrder),
    notPacked: rows.filter((row) => !row.collected).map(toOrder),
  }
}

// ── Track 4: scanner links + representative proof (migration 099) ───────────

export type RepcMethod = 'self' | 'proxy_consent' | 'proxy_qr_proof'

export const REPC_METHOD_LABEL: Record<RepcMethod, string> = {
  self: 'Self',
  proxy_consent: 'Consent code',
  proxy_qr_proof: 'Representative',
}

/** Header the part-timer scan page sends with every REPC API call. */
export const REPC_SCANNER_TOKEN_HEADER = 'x-scanner-token'

export type RepcLinkStatus = 'valid' | 'invalid' | 'expired' | 'revoked' | 'unavailable'

export const SCANNER_LINK_MAX_HOURS = 7 * 24

export const SCANNER_LINK_PRESETS = [
  { value: '4', label: '4 hours' },
  { value: '12', label: '12 hours' },
  { value: '24', label: '24 hours' },
  { value: 'custom', label: 'Custom' },
] as const

export type ScannerLinkRow = {
  id: string
  label: string
  expires_at: string
  revoked_at: string | null
  last_used_at: string | null
  scan_count: number
  created_at: string
}

export type ScannerLinkState = 'active' | 'expired' | 'revoked'

export function scannerLinkState(link: Pick<ScannerLinkRow, 'expires_at' | 'revoked_at'>, now: number): ScannerLinkState {
  if (link.revoked_at) return 'revoked'
  return new Date(link.expires_at).getTime() <= now ? 'expired' : 'active'
}

/** Who to check in: a scanned QR, or a BIB an organizer typed (never scanner links). */
export type RepcTarget = { qrPayload: string } | { bibNumber: string }

/** Verify-then-confirm card data (POST /api/repc/preview). */
export type RepcPreview = {
  /** null when staff found the runner by BIB instead of scanning a QR. */
  qrPayload: string | null
  runnerName: string
  bibNumber: string
  shirtSize: string | null
  alreadyCheckedIn: boolean
  collectionMethod: RepcMethod | null
  collectedAt: string | null
  pendingMerch: number
}

export function targetOfPreview(preview: Pick<RepcPreview, 'qrPayload' | 'bibNumber'>): RepcTarget {
  return preview.qrPayload ? { qrPayload: preview.qrPayload } : { bibNumber: preview.bibNumber }
}

export type RepresentativeInput = {
  name: string
  phone: string
  icNumber: string
}

const PHONE_RE = /^\+?[0-9]{9,15}$/

export function normalizeRepresentativePhone(phone: string): string {
  return phone.replace(/[\s-]/g, '')
}

/** Mirrors repc_check_in_core's checks so staff see problems before uploading photos. */
export function validateRepresentative(
  input: RepresentativeInput,
  photos: { face: Blob | null; ic: Blob | null }
): string | null {
  const name = input.name.trim()
  if (name.length < 2 || name.length > 80) return "Enter the representative's full name."
  if (!PHONE_RE.test(normalizeRepresentativePhone(input.phone))) return 'Enter a valid phone number for the representative.'
  const ic = input.icNumber.replace(/\s/g, '')
  if (ic && !/^[0-9]{6}-?[0-9]{2}-?[0-9]{4}$/.test(ic) && !/^[A-Za-z0-9]{5,15}$/.test(ic)) {
    return 'Enter a valid IC or passport number, or leave it empty.'
  }
  if (!photos.face) return "Take a photo of the representative's face."
  if (!photos.ic) return "Take a photo of the representative's IC."
  return null
}

/** 4 MB per photo on the API; the browser downscales well below this. */
export const REPC_PROOF_MAX_BYTES = 4 * 1024 * 1024
