// Covers: Track 5 (migration 100) — owner validation, pricing draft checks,
// unlock options (FR-77/78), organizer net (Track 2 percentage, no tax).
import { describe, expect, it } from 'vitest'
import {
  normalizePhotoOwner,
  organizerNet,
  ownerBadgeLabel,
  isPhotoLink,
  printedLink,
  unlockOptions,
  validatePricingDraft,
  type PhotoBundle,
  type PricingDraft,
} from '@/lib/photos'

describe('normalizePhotoOwner', () => {
  it('defaults to the organizer', () => {
    expect(normalizePhotoOwner(undefined, { allowPelikat: false })).toEqual({ ok: true, owner: { type: 'organizer' } })
  })

  it('keeps an optional organizer link and nothing else from the form', () => {
    expect(
      normalizePhotoOwner(
        { type: 'organizer', name: 'x', contactUrl: ' https://larian.example ', contactNote: 'y' },
        { allowPelikat: false }
      )
    ).toEqual({ ok: true, owner: { type: 'organizer', contact_url: 'https://larian.example' } })
    expect(normalizePhotoOwner({ type: 'organizer', contactUrl: '  ' }, { allowPelikat: false })).toEqual({
      ok: true,
      owner: { type: 'organizer' },
    })
    for (const contactUrl of ['larian.example', 'http://larian.example', 'javascript:alert(1)']) {
      expect(normalizePhotoOwner({ type: 'organizer', contactUrl }, { allowPelikat: false })).toMatchObject({
        ok: false,
        error: expect.stringContaining('https://'),
      })
    }
  })

  it('only lets admins upload Pelikat photos', () => {
    expect(normalizePhotoOwner({ type: 'pelikat' }, { allowPelikat: false })).toMatchObject({ ok: false })
    expect(normalizePhotoOwner({ type: 'pelikat' }, { allowPelikat: true })).toEqual({ ok: true, owner: { type: 'pelikat' } })
  })

  it('trims third-party details and needs a name plus a way to reach them', () => {
    expect(
      normalizePhotoOwner(
        { type: 'third_party', name: '  Snap   Studio ', contactUrl: ' https://wa.me/6012 ', contactNote: '' },
        { allowPelikat: false }
      )
    ).toEqual({ ok: true, owner: { type: 'third_party', name: 'Snap Studio', contact_url: 'https://wa.me/6012' } })
    expect(normalizePhotoOwner({ type: 'third_party', name: 'S' }, { allowPelikat: false })).toMatchObject({ ok: false })
    expect(normalizePhotoOwner({ type: 'third_party', name: 'Snap' }, { allowPelikat: false })).toMatchObject({
      ok: false,
      error: expect.stringContaining('contact'),
    })
    expect(
      normalizePhotoOwner({ type: 'third_party', name: 'Snap', contactUrl: 'http://x.example' }, { allowPelikat: false })
    ).toMatchObject({ ok: false, error: expect.stringContaining('https://') })
    expect(
      normalizePhotoOwner({ type: 'third_party', name: 'Snap', contactNote: 'DM @snap' }, { allowPelikat: false })
    ).toEqual({ ok: true, owner: { type: 'third_party', name: 'Snap', contact_note: 'DM @snap' } })
  })

  it('rejects unknown owner types', () => {
    expect(normalizePhotoOwner({ type: 'friend' as never }, { allowPelikat: true })).toMatchObject({ ok: false })
  })
})

describe('isPhotoLink', () => {
  it.each([
    ['https://wa.me/60123456789', true],
    ['https://photos.example/gallery?id=1', true],
    ['http://photos.example', false],
    ['https://example.com:bad/gallery', false],
    ['https://exa mple.com', false],
    [`https://photos.example/${'a'.repeat(300)}`, false],
  ])('%s', (url, expected) => {
    expect(isPhotoLink(url)).toBe(expected)
  })
})

// Same cases as test_link_text in pelikat-api/apps/tests/test_photo_watermark.py.
describe('printedLink', () => {
  it.each([
    ['https://wa.me/60123456789', 'wa.me/60123456789'],
    ['https://www.kk-photos.com/galleries/PBHM26/', 'kk-photos.com/galleries/PBHM26'],
    ['https://facebook.com/profile.php?id=123', 'facebook.com/profile.php?id=123'],
    [`https://wa.me/60123456789?text=${'x'.repeat(60)}`, 'wa.me/60123456789'],
    [`https://photos.example/${'a'.repeat(60)}`, `photos.example/${'a'.repeat(60)}`],
    [`https://photos.example/${'a'.repeat(100)}`, 'photos.example'],
    [`https://${'h'.repeat(120)}`, 'h'.repeat(100)],
    ['', ''],
  ])('%s', (url, expected) => {
    expect(printedLink(url)).toBe(expected)
  })
})

describe('ownerBadgeLabel', () => {
  it('names each owner', () => {
    expect(ownerBadgeLabel('pelikat', null)).toBe('Official · Pelikat')
    expect(ownerBadgeLabel('third_party', 'Snap')).toBe('Third-party · Snap')
    expect(ownerBadgeLabel('organizer', null)).toBe('Organizer · Organizer')
  })
})

describe('validatePricingDraft', () => {
  const draft = (patch: Partial<PricingDraft> = {}): PricingDraft => ({
    singleEnabled: true,
    singlePrice: '5',
    bundles: [
      { name: '5 photos', count: '5', price: '20', active: true },
      { id: 'b-all', name: 'All my photos', count: '', price: '35.50', active: true },
    ],
    ...patch,
  })

  it('builds the RPC payload', () => {
    expect(validatePricingDraft(draft())).toEqual({
      ok: true,
      payload: {
        single_price: 5,
        bundles: [
          { name: '5 photos', photo_count: 5, price: 20, is_active: true },
          { id: 'b-all', name: 'All my photos', photo_count: null, price: 35.5, is_active: true },
        ],
      },
    })
  })

  it('sends null when single photos are off', () => {
    const result = validatePricingDraft(draft({ singleEnabled: false, singlePrice: 'abc' }))
    expect(result).toMatchObject({ ok: true, payload: { single_price: null } })
  })

  it.each([
    [{ singlePrice: '0.50' }, 'Single photo price'],
    [{ singlePrice: '501' }, 'Single photo price'],
    [{ singlePrice: '5.555' }, 'Single photo price'],
    [{ bundles: [{ name: '', count: '5', price: '20', active: true }] }, 'needs a name'],
    [{ bundles: [{ name: 'One', count: '1', price: '20', active: true }] }, '2–50 photos'],
    [{ bundles: [{ name: 'Big', count: '5', price: '2001', active: true }] }, 'price must be'],
    [
      {
        bundles: [
          { name: 'A', count: '5', price: '20', active: true },
          { name: 'B', count: '5', price: '18', active: true },
        ],
      },
      'same size',
    ],
  ])('rejects %j', (patch, message) => {
    expect(validatePricingDraft(draft(patch as Partial<PricingDraft>))).toMatchObject({
      ok: false,
      error: expect.stringContaining(message),
    })
  })

  it('caps active bundles at six', () => {
    const bundles = [2, 3, 5, 10, 15, 20, 30].map((n) => ({ name: `${n}`, count: String(n), price: '10', active: true }))
    expect(validatePricingDraft(draft({ bundles }))).toMatchObject({ ok: false, error: expect.stringContaining('6') })
  })
})

describe('organizerNet', () => {
  it('takes the percentage off the listed price', () => {
    expect(organizerNet(10, 5)).toBe(9.5)
    expect(organizerNet(12.5, 7.5)).toBe(11.56)
    expect(organizerNet(10, 0)).toBe(10)
  })
})

describe('unlockOptions', () => {
  const bundles: PhotoBundle[] = [
    { id: 'b5', seller: 'organizer', name: '5-pack', photo_count: 5, price: 20 },
    { id: 'ball', seller: 'organizer', name: 'All my photos', photo_count: null, price: 35 },
    { id: 'p2', seller: 'pelikat', name: 'Pelikat pair', photo_count: 2, price: 14 },
  ]

  it('lists singles, bundles that fit and the all-pack, cheapest first', () => {
    const options = unlockOptions({ count: 3, seller: 'organizer', singlePrice: 5, bundles, credits: [] })
    expect(options.map((o) => [o.key, o.price, o.bestValue])).toEqual([
      ['single', 15, true],
      ['bundle:b5', 20, false],
      ['bundle:ball', 35, false],
    ])
    expect(options[1].detail).toContain('2 credits to use later')
  })

  it('marks a bundle best value when it beats singles', () => {
    const options = unlockOptions({ count: 5, seller: 'organizer', singlePrice: 5, bundles, credits: [] })
    expect(options[0]).toMatchObject({ key: 'bundle:b5', bestValue: true })
  })

  it('drops bundles that are too small and singles over the 20-photo limit', () => {
    const options = unlockOptions({ count: 21, seller: 'organizer', singlePrice: 5, bundles, credits: [] })
    expect(options.map((o) => o.key)).toEqual(['bundle:ball'])
    expect(options[0].bestValue).toBe(false)
  })

  it('puts credits for the same pool first', () => {
    const options = unlockOptions({
      count: 2,
      seller: 'pelikat',
      singlePrice: null,
      bundles,
      credits: [
        { purchase_id: 'pp1', seller: 'pelikat', name: 'Pelikat pair', remaining: 2 },
        { purchase_id: 'pp2', seller: 'organizer', name: '5-pack', remaining: 4 },
        { purchase_id: 'pp3', seller: 'pelikat', name: 'Old', remaining: 1 },
      ],
    })
    expect(options.map((o) => o.key)).toEqual(['credits:pp1', 'bundle:p2'])
    expect(options[0]).toMatchObject({ kind: 'credits', price: 0, purchaseId: 'pp1' })
  })

  it('returns nothing for an empty selection', () => {
    expect(unlockOptions({ count: 0, seller: 'organizer', singlePrice: 5, bundles, credits: [] })).toEqual([])
  })
})
