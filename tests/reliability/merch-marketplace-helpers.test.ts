// Covers: FR-70 (UC16 checkout split + delivery fee), FR-37 (order deadline entry) — Track 3 marketplace helpers

import { describe, expect, it } from 'vitest'
import {
  formatShippingAddress,
  fromMalaysiaDateTimeLocal,
  groupCheckoutLines,
  isMerchDeadlinePassed,
  resolveFulfillment,
  toMalaysiaDateTimeLocal,
  validateShippingAddress,
  type MerchCartLine,
} from '@/lib/merch'

const line = (over: Partial<MerchCartLine> = {}): MerchCartLine => ({
  variantId: 'v1',
  productId: 'p1',
  name: 'Tee',
  variantLabel: 'M',
  price: 50,
  imagePath: null,
  quantity: 1,
  organizerId: 'org-a',
  eventId: 'evt-a1',
  fulfillmentMode: 'pickup',
  deliveryFee: 0,
  orderDeadline: '2100-01-01T00:00:00Z',
  ...over,
})

describe('groupCheckoutLines — mirrors merch_checkout() order splitting', () => {
  it('splits by organizer, fulfilment and (for pickup) event', () => {
    const groups = groupCheckoutLines([
      line({ variantId: 'a', eventId: 'evt-a1' }),
      line({ variantId: 'b', eventId: 'evt-a2' }),
      line({ variantId: 'c', organizerId: 'org-b', eventId: null, fulfillmentMode: 'delivery', deliveryFee: 8 }),
      line({ variantId: 'd', eventId: 'evt-a1', quantity: 2, price: 10 }),
    ])

    expect(groups.map((g) => [g.organizerId, g.fulfillment, g.eventId, g.lines.map((l) => l.variantId)])).toEqual([
      ['org-a', 'pickup', 'evt-a1', ['a', 'd']],
      ['org-a', 'pickup', 'evt-a2', ['b']],
      ['org-b', 'delivery', null, ['c']],
    ])
    expect(groups[0]).toMatchObject({ subtotal: 70, deliveryFee: 0, total: 70 })
  })

  it('a delivery order pays one flat fee: the highest among its items, across events', () => {
    const [group] = groupCheckoutLines([
      line({ variantId: 'a', fulfillmentMode: 'delivery', deliveryFee: 5, eventId: 'evt-a1' }),
      line({ variantId: 'b', fulfillmentMode: 'both', fulfillment: 'delivery', deliveryFee: 8, eventId: 'evt-a2' }),
      line({ variantId: 'c', fulfillmentMode: 'delivery', deliveryFee: 0, eventId: null, price: 19.99 }),
    ])
    expect(group.eventId).toBeNull()
    expect(group).toMatchObject({ subtotal: 119.99, deliveryFee: 8, total: 127.99 })
  })

  it('ignores the delivery fee for pickup lines and leaves out undecided "both" lines', () => {
    const groups = groupCheckoutLines([
      line({ variantId: 'a', fulfillmentMode: 'both', fulfillment: 'pickup', deliveryFee: 8 }),
      line({ variantId: 'b', fulfillmentMode: 'both' }),
    ])
    expect(groups).toHaveLength(1)
    expect(groups[0]).toMatchObject({ fulfillment: 'pickup', deliveryFee: 0, total: 50 })
  })

  it('rounds money to sen without float drift', () => {
    const [group] = groupCheckoutLines([
      line({ variantId: 'a', price: 0.1, quantity: 3 }),
      line({ variantId: 'b', price: 0.2, quantity: 1 }),
    ])
    expect(group.subtotal).toBe(0.5)
  })
})

describe('resolveFulfillment', () => {
  it('uses the product mode unless the product offers both', () => {
    expect(resolveFulfillment({ fulfillmentMode: 'pickup', fulfillment: 'delivery' })).toBe('pickup')
    expect(resolveFulfillment({ fulfillmentMode: 'delivery' })).toBe('delivery')
    expect(resolveFulfillment({ fulfillmentMode: 'both' })).toBeNull()
    expect(resolveFulfillment({ fulfillmentMode: 'both', fulfillment: 'delivery' })).toBe('delivery')
  })
})

describe('validateShippingAddress — same rules as merch_normalize_shipping_address', () => {
  const ok = {
    recipient_name: 'Run Runner',
    phone: '+60 12-345 6789',
    line1: '1 Jalan Larian',
    postcode: '50450',
    city: 'Kuala Lumpur',
    state: 'WP Kuala Lumpur',
  }

  it('accepts a complete Malaysian address (spaces and dashes in the phone are fine)', () => {
    expect(validateShippingAddress(ok)).toBeNull()
  })

  it.each([
    [{ recipient_name: ' ' }, 'Enter the recipient name.'],
    [{ recipient_name: 'x'.repeat(101) }, 'Enter the recipient name.'],
    [{ phone: '12345' }, 'Enter a valid phone number for the courier.'],
    [{ phone: '01a2345678' }, 'Enter a valid phone number for the courier.'],
    [{ line1: '' }, 'Enter the street address.'],
    [{ postcode: '5045' }, 'Enter a 5-digit postcode.'],
    [{ city: '' }, 'Enter the city.'],
    [{ state: '' }, 'Choose the state.'],
  ])('rejects %o', (patch, message) => {
    expect(validateShippingAddress({ ...ok, ...patch })).toBe(message)
  })

  it('formats address lines, skipping an empty line 2', () => {
    expect(formatShippingAddress({ ...ok, line2: '  ' })).toEqual([
      '1 Jalan Larian',
      '50450 Kuala Lumpur',
      'WP Kuala Lumpur',
    ])
  })
})

describe('order deadlines in Malaysia time (UTC+8)', () => {
  it('round-trips a datetime-local value entered in MYT', () => {
    const iso = fromMalaysiaDateTimeLocal('2026-12-31T23:59')
    expect(iso).toBe('2026-12-31T15:59:00.000Z')
    expect(toMalaysiaDateTimeLocal(iso!)).toBe('2026-12-31T23:59')
  })

  it('rejects malformed input', () => {
    expect(fromMalaysiaDateTimeLocal('')).toBeNull()
    expect(fromMalaysiaDateTimeLocal('31/12/2026 23:59')).toBeNull()
    expect(fromMalaysiaDateTimeLocal('2026-13-45T99:99')).toBeNull()
  })

  it('a deadline at or before now is passed', () => {
    const now = Date.parse('2026-12-13T00:00:00Z')
    expect(isMerchDeadlinePassed('2026-12-13T00:00:00Z', now)).toBe(true)
    expect(isMerchDeadlinePassed('2026-12-13T00:00:01Z', now)).toBe(false)
  })
})
