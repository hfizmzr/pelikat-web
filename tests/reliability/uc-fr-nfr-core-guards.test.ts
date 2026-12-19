// Covers: UC/FR/NFR core guards — payment barrel, FR-60 pace/distance math, FR-13 event lifecycle, NFR10 guard helpers

import { afterEach, describe, expect, it } from 'vitest'
import { DjangoApiError, getDjangoConfig } from '@/lib/django'
import {
  RACE_CONSOLE_STATUSES,
  isRaceDay,
  isUpcomingRace,
  malaysiaToday,
} from '@/lib/event-dates'
import { formatTotalTime } from '@/lib/format-duration'
import * as paymentsBarrel from '@/lib/payments'
import * as paymentsMock from '@/lib/payments/mock'
import { isConfirmedStatus } from '@/lib/registration-status'
import {
  REPC_CHECK_IN_RPC,
  REPC_METHOD_LABEL,
  normalizeRepcCheckInResult,
  normalizeRepresentativePhone,
  scannerLinkState,
  validateRepresentative,
} from '@/lib/repc'
import {
  formatDistance,
  formatDuration,
  formatPace,
  polylineBounds,
  simplifyPoints,
} from '@/lib/run-card'

describe('payments barrel re-exports (single source of truth)', () => {
  const prevClient = process.env.NEXT_PUBLIC_PAYMENT_PROVIDER
  const prevServer = process.env.PAYMENT_PROVIDER

  afterEach(() => {
    if (prevClient === undefined) delete process.env.NEXT_PUBLIC_PAYMENT_PROVIDER
    else process.env.NEXT_PUBLIC_PAYMENT_PROVIDER = prevClient
    if (prevServer === undefined) delete process.env.PAYMENT_PROVIDER
    else process.env.PAYMENT_PROVIDER = prevServer
  })

  it('re-exports the exact gate functions from payments/mock', () => {
    expect(paymentsBarrel.getPaymentProvider).toBe(paymentsMock.getPaymentProvider)
    expect(paymentsBarrel.getServerPaymentProvider).toBe(paymentsMock.getServerPaymentProvider)
  })

  it('supports mock/hitpay gates and rejects unknown providers loudly', () => {
    delete process.env.NEXT_PUBLIC_PAYMENT_PROVIDER
    delete process.env.PAYMENT_PROVIDER
    expect(paymentsBarrel.getPaymentProvider()).toBe('mock')
    expect(paymentsBarrel.getServerPaymentProvider()).toBe('mock')

    process.env.NEXT_PUBLIC_PAYMENT_PROVIDER = 'hitpay'
    process.env.PAYMENT_PROVIDER = 'hitpay'
    expect(paymentsBarrel.getPaymentProvider()).toBe('hitpay')
    expect(paymentsBarrel.getServerPaymentProvider()).toBe('hitpay')

    process.env.NEXT_PUBLIC_PAYMENT_PROVIDER = 'unknown-gw'
    expect(() => paymentsBarrel.getPaymentProvider()).toThrow(/not implemented yet/)
    process.env.PAYMENT_PROVIDER = 'unknown-gw'
    expect(() => paymentsBarrel.getServerPaymentProvider()).toThrow(/not implemented yet/)
  })
})

describe('FR-60 pace, distance, duration, and route geometry guards', () => {
  it('formats distance, pace (including float-noise rounding), and duration accurately', () => {
    expect(formatDistance(10)).toBe('10.00 km')
    expect(formatDistance(21.0975)).toBe('21.10 km')

    // 5.3 min/km = 5:18 /km even with IEEE-754 noise (0.2999... * 60)
    expect(formatPace(5.3)).toBe('5:18 /km')
    expect(formatPace(6)).toBe('6:00 /km')
    expect(formatPace(30 / 5)).toBe('6:00 /km')

    expect(formatDuration(-5)).toBe('0m 0s')
    expect(formatDuration(59.9)).toBe('0m 59s')
    expect(formatDuration(3665)).toBe('1h 01m 05s')

    expect(formatTotalTime(-10)).toBe('0m 0s')
    expect(formatTotalTime(3599)).toBe('59m 59s')
    expect(formatTotalTime(3600)).toBe('1h 0m')
    expect(formatTotalTime(99 * 3600 + 59 * 60)).toBe('99h 59m')
    expect(formatTotalTime(100 * 3600)).toBe('100h')
  })

  it('simplifies long tracks within maxPoints while preserving the final point', () => {
    const raw = Array.from({ length: 500 }, (_, i) => ({
      lat: 3.1 + i * 0.0001,
      lon: 101.6 + i * 0.0001,
      ts: i * 1000,
    }))
    const simplified = simplifyPoints(raw, 50)
    expect(simplified.length).toBeLessThanOrEqual(50)
    expect(simplified[0]).toEqual(raw[0])
    expect(simplified[simplified.length - 1]).toEqual(raw[raw.length - 1])

    const short = raw.slice(0, 10)
    expect(simplifyPoints(short, 50)).toBe(short)
  })

  it('returns null polyline bounds when there is insufficient or zero movement', () => {
    expect(polylineBounds([])).toBeNull()
    expect(polylineBounds([{ lat: 3.1, lon: 101.6, ts: 0 }])).toBeNull()
    expect(
      polylineBounds([
        { lat: 3.1, lon: 101.6, ts: 0 },
        { lat: 3.1, lon: 101.6, ts: 1000 },
      ]),
    ).toBeNull()

    expect(
      polylineBounds([
        { lat: 3.1, lon: 101.6, ts: 0 },
        { lat: 3.2, lon: 101.5, ts: 1000 },
      ]),
    ).toEqual({ minLat: 3.1, maxLat: 3.2, minLon: 101.5, maxLon: 101.6 })
  })
})

describe('FR-13 event status lifecycle guards', () => {
  it('permits only published and closed statuses in the race console', () => {
    expect(RACE_CONSOLE_STATUSES).toEqual(['published', 'closed'])
    const today = '2026-12-19'

    expect(isUpcomingRace({ status: 'published', event_date: today }, today)).toBe(true)
    expect(isUpcomingRace({ status: 'closed', event_date: '2026-12-20' }, today)).toBe(true)
    expect(isUpcomingRace({ status: 'draft', event_date: '2026-12-25' }, today)).toBe(false)
    expect(isUpcomingRace({ status: 'cancelled', event_date: '2026-12-25' }, today)).toBe(false)
    expect(isUpcomingRace({ status: 'archived', event_date: '2026-12-25' }, today)).toBe(false)
    expect(isUpcomingRace({ status: 'published', event_date: '2026-12-18' }, today)).toBe(false)
  })

  it('computes Malaysian calendar day boundaries and exact race-day matches', () => {
    expect(malaysiaToday(new Date('2026-12-18T15:59:59Z'))).toBe('2026-12-18')
    expect(malaysiaToday(new Date('2026-12-18T16:00:00Z'))).toBe('2026-12-19')
    expect(isRaceDay('2026-12-19', '2026-12-19')).toBe(true)
    expect(isRaceDay('2026-12-20', '2026-12-19')).toBe(false)
  })
})

describe('NFR10 confirmation, idempotency, and guard helpers', () => {
  const prevUrl = process.env.DJANGO_URL
  const prevKey = process.env.INTERNAL_API_KEY

  afterEach(() => {
    if (prevUrl === undefined) delete process.env.DJANGO_URL
    else process.env.DJANGO_URL = prevUrl
    if (prevKey === undefined) delete process.env.INTERNAL_API_KEY
    else process.env.INTERNAL_API_KEY = prevKey
  })

  it('recognizes only paid and waived registration statuses as confirmed', () => {
    expect(isConfirmedStatus('paid')).toBe(true)
    expect(isConfirmedStatus('waived')).toBe(true)
    for (const status of ['pending', 'refunded', 'cancelled', '', null, undefined]) {
      expect(isConfirmedStatus(status)).toBe(false)
    }
  })

  it('normalizes REPC check-in RPC results safely and partitions merch handover', () => {
    expect(REPC_CHECK_IN_RPC).toBe('repc_check_in_with_merch')
    expect(REPC_METHOD_LABEL.proxy_qr_proof).toBe('Representative')

    expect(normalizeRepcCheckInResult(null)).toEqual({
      success: false,
      message: 'Could not complete check-in.',
      registrationId: null,
      bibNumber: null,
      runnerName: null,
      shirtSize: null,
      remainingQty: null,
      alreadyCheckedIn: false,
      merch: null,
    })

    const res = normalizeRepcCheckInResult({
      success: true,
      message: 'Checked in',
      registration_id: 'reg-1',
      bib_number: 'A101',
      runner_name: 'Aina',
      shirt_size: 'M',
      remaining_qty: 9,
      already_checked_in: false,
      merch: [
        { order_number: 'ORD-1', item_count: 2, collected: true },
        { order_number: 'ORD-2', item_count: 1, collected: false },
      ],
    })
    expect(res.merch).toEqual({
      collected: [{ orderNumber: 'ORD-1', itemCount: 2 }],
      notPacked: [{ orderNumber: 'ORD-2', itemCount: 1 }],
    })
  })

  it('evaluates scanner link lifecycle with revocation taking precedence over expiry', () => {
    const now = Date.parse('2026-12-19T12:00:00Z')
    expect(scannerLinkState({ expires_at: '2026-12-19T11:00:00Z', revoked_at: '2026-12-19T10:00:00Z' }, now)).toBe('revoked')
    expect(scannerLinkState({ expires_at: '2026-12-19T12:00:00Z', revoked_at: null }, now)).toBe('expired')
    expect(scannerLinkState({ expires_at: '2026-12-19T13:00:00Z', revoked_at: null }, now)).toBe('active')
  })

  it('normalizes representative phones and validates required proof fields', () => {
    expect(normalizeRepresentativePhone('+60 12-345 6789')).toBe('+60123456789')
    const blob = new Blob(['x'], { type: 'image/jpeg' })

    expect(
      validateRepresentative({ name: 'A', phone: '+60123456789', icNumber: '' }, { face: blob, ic: blob }),
    ).toMatch(/full name/i)
    expect(
      validateRepresentative({ name: 'Ali Bin Abu', phone: '123', icNumber: '' }, { face: blob, ic: blob }),
    ).toMatch(/phone number/i)
    expect(
      validateRepresentative({ name: 'Ali Bin Abu', phone: '+60123456789', icNumber: '!' }, { face: blob, ic: blob }),
    ).toMatch(/IC or passport/i)
    expect(
      validateRepresentative({ name: 'Ali Bin Abu', phone: '+60123456789', icNumber: '' }, { face: null, ic: blob }),
    ).toMatch(/face/i)
    expect(
      validateRepresentative({ name: 'Ali Bin Abu', phone: '+60123456789', icNumber: '' }, { face: blob, ic: null }),
    ).toMatch(/IC/i)
    expect(
      validateRepresentative(
        { name: 'Ali Bin Abu', phone: '+60 12-345 6789', icNumber: '900101-14-5555' },
        { face: blob, ic: blob },
      ),
    ).toBeNull()
  })

  it('preserves DjangoApiError metadata and fails fast when Django config env vars are missing', () => {
    const err = new DjangoApiError('bad request', { amount: ['invalid'] }, 400)
    expect(err.name).toBe('DjangoApiError')
    expect(err.status).toBe(400)
    expect(err.errors).toEqual({ amount: ['invalid'] })
    expect(new DjangoApiError('unknown').status).toBe(0)

    delete process.env.DJANGO_URL
    expect(() => getDjangoConfig()).toThrow(/INTERNAL_API_KEY \/ DJANGO_URL not configured/)

    process.env.DJANGO_URL = 'http://django-test.local'
    delete process.env.INTERNAL_API_KEY
    expect(() => getDjangoConfig()).toThrow(/INTERNAL_API_KEY \/ DJANGO_URL not configured/)
  })
})
