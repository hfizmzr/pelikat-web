// Track 5 (migration 100): photo ownership, HD pricing pools and unlock
// options. Framework-neutral so server actions, Server Components and
// client components can all import it.

export const ORIGINALS_BUCKET = 'race-photos'
export const WATERMARKED_BUCKET = 'race-photos-watermarked'

export type PhotoOwnerType = 'organizer' | 'pelikat' | 'third_party'
export type PhotoSeller = 'organizer' | 'pelikat'

export type PhotoOwnerInput = {
  type: PhotoOwnerType
  name?: string
  contactUrl?: string
  contactNote?: string
}

/** Payload enqueue_photo_batch expects (snake_case, trimmed). */
export type PhotoOwnerPayload = {
  type: PhotoOwnerType
  name?: string
  contact_url?: string
  contact_note?: string
}

export const OWNER_NAME_MAX = 60
export const CONTACT_URL_MAX = 300
export const CONTACT_NOTE_MAX = 280

const HTTPS_URL = /^https:\/\/\S{4,}$/

/** A photo link the database accepts (blank is the caller's concern). */
export function isPhotoLink(url: string): boolean {
  return HTTPS_URL.test(url) && url.length <= CONTACT_URL_MAX
}

const PRINTED_LINK_MAX = 60

/**
 * The link as the photo worker prints it, for the upload preview. Mirrors
 * link_text in pelikat-api/apps/ai_photos/watermark.py; keep both in step.
 */
export function printedLink(url: string): string {
  let text = url.trim().replace(/^https?:\/\/(www\.)?/i, '').replace(/\/+$/, '')
  if (text.length > PRINTED_LINK_MAX) text = text.split(/[?#]/)[0].replace(/\/+$/, '')
  if (text.length > PRINTED_LINK_MAX) text = text.split('/')[0]
  return text.slice(0, PRINTED_LINK_MAX)
}

/**
 * The event's public page, which the worker prints on photos without a link of
 * their own. Null when the site address or the event's slug isn't set yet.
 */
export function eventPageUrl(slug: string | null | undefined): string | null {
  const site = process.env.NEXT_PUBLIC_APP_URL?.replace(/\/+$/, '')
  return site && slug ? `${site}/events/${slug}` : null
}

/**
 * Same rules as photo_normalize_owner (migrations 100, 104), checked before
 * the upload so a bad link or third-party form never reaches storage. Only
 * admins may upload Pelikat-owned photos.
 */
export function normalizePhotoOwner(
  owner: PhotoOwnerInput | null | undefined,
  { allowPelikat }: { allowPelikat: boolean }
): { ok: true; owner: PhotoOwnerPayload } | { ok: false; error: string } {
  const type = owner?.type ?? 'organizer'
  const contactUrl = (owner?.contactUrl ?? '').trim()
  if (type === 'organizer') {
    if (contactUrl && !isPhotoLink(contactUrl)) return { ok: false, error: 'Your link must start with https://' }
    return { ok: true, owner: { type, ...(contactUrl ? { contact_url: contactUrl } : {}) } }
  }
  if (type === 'pelikat') {
    return allowPelikat
      ? { ok: true, owner: { type } }
      : { ok: false, error: 'Only Pelikat admins can upload Pelikat-owned photos.' }
  }
  if (type !== 'third_party') return { ok: false, error: 'Choose who owns these photos.' }

  const name = (owner?.name ?? '').replace(/\s+/g, ' ').trim()
  const contactNote = (owner?.contactNote ?? '').trim()
  if (name.length < 2 || name.length > OWNER_NAME_MAX) {
    return { ok: false, error: `Photographer name must be 2–${OWNER_NAME_MAX} characters.` }
  }
  if (contactUrl && !isPhotoLink(contactUrl)) {
    return { ok: false, error: 'Contact link must start with https://' }
  }
  if (contactNote.length > CONTACT_NOTE_MAX) {
    return { ok: false, error: `Contact instructions must be at most ${CONTACT_NOTE_MAX} characters.` }
  }
  if (!contactUrl && !contactNote) {
    return { ok: false, error: 'Add a contact link or instructions for the photographer.' }
  }
  return {
    ok: true,
    owner: {
      type,
      name,
      ...(contactUrl ? { contact_url: contactUrl } : {}),
      ...(contactNote ? { contact_note: contactNote } : {}),
    },
  }
}

export function ownerBadgeLabel(type: PhotoOwnerType, name: string | null | undefined): string {
  if (type === 'pelikat') return 'Official · Pelikat'
  if (type === 'third_party') return `Third-party · ${name || 'Photographer'}`
  return `Organizer · ${name || 'Organizer'}`
}

export function sellerForOwner(type: PhotoOwnerType): PhotoSeller | null {
  return type === 'third_party' ? null : type
}

export const SELLER_LABEL: Record<PhotoSeller, string> = {
  organizer: 'Organizer photos',
  pelikat: 'Pelikat photos',
}

export function formatRm(amount: number): string {
  return `RM ${amount.toFixed(2)}`
}

// ── Pricing ──────────────────────────────────────────────────────────────────

export type PhotoBundle = {
  id: string
  seller: PhotoSeller
  name: string
  /** null = every photo of the runner in this pool ("all my photos") */
  photo_count: number | null
  price: number
}

export type PhotoCredit = {
  purchase_id: string
  seller: PhotoSeller
  name: string
  remaining: number
}

export const SINGLE_PRICE_MIN = 1
export const SINGLE_PRICE_MAX = 500
export const BUNDLE_PRICE_MAX = 2000
export const BUNDLE_COUNT_MIN = 2
export const BUNDLE_COUNT_MAX = 50
export const MAX_ACTIVE_BUNDLES = 6
export const MAX_SINGLE_SELECTION = 20

export type PricingDraftBundle = {
  id?: string
  name: string
  /** '' = all my photos */
  count: string
  price: string
  active: boolean
}

export type PricingDraft = {
  singleEnabled: boolean
  singlePrice: string
  bundles: PricingDraftBundle[]
}

export type PricingPayload = {
  single_price: number | null
  bundles: { id?: string; name: string; photo_count: number | null; price: number; is_active: boolean }[]
}

function parseMoney(value: string): number | null {
  if (!/^\d+(\.\d{1,2})?$/.test(value.trim())) return null
  return Number(value)
}

/** Client-side mirror of photo_save_pricing's checks (the RPC re-checks). */
export function validatePricingDraft(
  draft: PricingDraft
): { ok: true; payload: PricingPayload } | { ok: false; error: string } {
  let singlePrice: number | null = null
  if (draft.singleEnabled) {
    singlePrice = parseMoney(draft.singlePrice)
    if (singlePrice == null || singlePrice < SINGLE_PRICE_MIN || singlePrice > SINGLE_PRICE_MAX) {
      return { ok: false, error: `Single photo price must be between RM ${SINGLE_PRICE_MIN} and RM ${SINGLE_PRICE_MAX}.` }
    }
  }

  const bundles: PricingPayload['bundles'] = []
  const activeSizes = new Set<string>()
  for (const [index, bundle] of draft.bundles.entries()) {
    const name = bundle.name.trim()
    const label = name || `Bundle ${index + 1}`
    if (!name || name.length > 40) return { ok: false, error: `${label} needs a name (up to 40 characters).` }
    let count: number | null = null
    if (bundle.count.trim() !== '') {
      count = Number(bundle.count)
      if (!Number.isInteger(count) || count < BUNDLE_COUNT_MIN || count > BUNDLE_COUNT_MAX) {
        return { ok: false, error: `${label} must hold ${BUNDLE_COUNT_MIN}–${BUNDLE_COUNT_MAX} photos, or all photos.` }
      }
    }
    const price = parseMoney(bundle.price)
    if (price == null || price < 1 || price > BUNDLE_PRICE_MAX) {
      return { ok: false, error: `${label} price must be between RM 1 and RM ${BUNDLE_PRICE_MAX}.` }
    }
    if (bundle.active) {
      const size = count == null ? 'all' : String(count)
      if (activeSizes.has(size)) {
        return { ok: false, error: `Two active bundles have the same size (${count ?? 'all photos'}).` }
      }
      activeSizes.add(size)
    }
    bundles.push({ ...(bundle.id ? { id: bundle.id } : {}), name, photo_count: count, price, is_active: bundle.active })
  }
  if (activeSizes.size > MAX_ACTIVE_BUNDLES) {
    return { ok: false, error: `At most ${MAX_ACTIVE_BUNDLES} active bundles.` }
  }
  return { ok: true, payload: { single_price: singlePrice, bundles } }
}

/** What the organizer keeps of a sale after Pelikat's percentage (no tax). */
export function organizerNet(price: number, feePct: number): number {
  const fee = Math.round(price * feePct) / 100
  return Math.round((price - fee) * 100) / 100
}

// ── Unlock options ───────────────────────────────────────────────────────────

export type UnlockOption =
  | { kind: 'credits'; key: string; purchaseId: string; label: string; detail: string; price: 0; bestValue: false }
  | { kind: 'single' | 'bundle' | 'all'; key: string; bundleId: string | null; label: string; detail: string; price: number; bestValue: boolean }

/**
 * The ways a runner can unlock `count` selected photos of one pool: their
 * own credits first, then single photos, bundles that fit and the
 * all-photos pack, cheapest first. The cheapest paid option is marked.
 */
export function unlockOptions({
  count,
  seller,
  singlePrice,
  bundles,
  credits,
}: {
  count: number
  seller: PhotoSeller
  singlePrice: number | null | undefined
  bundles: PhotoBundle[]
  credits: PhotoCredit[]
}): UnlockOption[] {
  if (count < 1) return []
  const out: UnlockOption[] = []

  for (const credit of credits) {
    if (credit.seller === seller && credit.remaining >= count) {
      out.push({
        kind: 'credits',
        key: `credits:${credit.purchase_id}`,
        purchaseId: credit.purchase_id,
        label: `Use ${count} credit${count === 1 ? '' : 's'}`,
        detail: `${credit.name} · ${credit.remaining} left`,
        price: 0,
        bestValue: false,
      })
    }
  }

  const paid: Extract<UnlockOption, { kind: 'single' | 'bundle' | 'all' }>[] = []
  if (singlePrice != null && count <= MAX_SINGLE_SELECTION) {
    paid.push({
      kind: 'single',
      key: 'single',
      bundleId: null,
      label: count === 1 ? 'This photo' : `${count} single photos`,
      detail: `${formatRm(singlePrice)} each`,
      price: Math.round(singlePrice * count * 100) / 100,
      bestValue: false,
    })
  }
  for (const bundle of bundles) {
    if (bundle.seller !== seller) continue
    if (bundle.photo_count == null) {
      paid.push({ kind: 'all', key: `bundle:${bundle.id}`, bundleId: bundle.id, label: bundle.name,
        detail: 'Every photo of you, including ones matched later', price: bundle.price, bestValue: false })
    } else if (bundle.photo_count >= count) {
      const extra = bundle.photo_count - count
      paid.push({ kind: 'bundle', key: `bundle:${bundle.id}`, bundleId: bundle.id, label: bundle.name,
        detail: extra > 0 ? `${bundle.photo_count} photos · ${extra} credit${extra === 1 ? '' : 's'} to use later` : `${bundle.photo_count} photos`,
        price: bundle.price, bestValue: false })
    }
  }
  paid.sort((a, b) => a.price - b.price)
  if (paid.length > 1) paid[0] = { ...paid[0], bestValue: true }
  return [...out, ...paid]
}
