// Covers: run share card geometry + rendering lib (docs/superpowers/plans/2026-11-21-run-share-card.md Task 2)

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  formatDistance,
  formatPace,
  formatDuration,
  simplifyPoints,
  polylineBounds,
  drawRunCard,
  cardToBlob,
  uploadRunCard,
  type GpsPoint,
} from '@/lib/run-card'

// ── Formatting ──────────────────────────────────────────────────────────────

describe('formatDistance', () => {
  it('formats km with 2 decimals', () => {
    expect(formatDistance(5.023)).toBe('5.02 km')
    expect(formatDistance(10)).toBe('10.00 km')
  })
})

describe('formatPace', () => {
  it('formats mm:ss /km with floored seconds', () => {
    expect(formatPace(5.3)).toBe('5:18 /km')
    expect(formatPace(5.9999)).toBe('5:59 /km')
    expect(formatPace(6)).toBe('6:00 /km')
  })
})

describe('formatDuration', () => {
  it('formats under an hour as m s', () => {
    expect(formatDuration(26 * 60 + 35)).toBe('26m 35s')
    expect(formatDuration(59.9)).toBe('0m 59s')
  })

  it('pads minutes/seconds once hours appear', () => {
    expect(formatDuration(3600 + 5 * 60 + 23)).toBe('1h 05m 23s')
    expect(formatDuration(2 * 3600)).toBe('2h 00m 00s')
  })
})

// ── Geometry ────────────────────────────────────────────────────────────────

function point(i: number): GpsPoint {
  // Small deterministic track around (3.1, 101.6) — Klang Valley-ish.
  return { lat: 3.1 + i * 0.0001, lon: 101.6 + i * 0.0002, ts: i * 1000 }
}

describe('simplifyPoints', () => {
  it('returns the input unchanged when within maxPoints', () => {
    const pts = Array.from({ length: 200 }, (_, i) => point(i))
    expect(simplifyPoints(pts)).toBe(pts)
  })

  it('downsamples long tracks to at most maxPoints, keeping first and last', () => {
    const pts = Array.from({ length: 300 }, (_, i) => point(i))
    const out = simplifyPoints(pts)
    expect(out.length).toBeLessThanOrEqual(200)
    expect(out[0]).toBe(pts[0])
    expect(out[out.length - 1]).toBe(pts[pts.length - 1])
  })

  it('downsamples thousands of points without iterating raw strokes', () => {
    const pts = Array.from({ length: 5000 }, (_, i) => point(i))
    expect(simplifyPoints(pts).length).toBeLessThanOrEqual(200)
  })

  it('honours a custom maxPoints and empty input', () => {
    const pts = Array.from({ length: 50 }, (_, i) => point(i))
    expect(simplifyPoints(pts, 10).length).toBeLessThanOrEqual(10)
    expect(simplifyPoints([])).toEqual([])
  })
})

describe('polylineBounds', () => {
  it('returns null for fewer than 2 points', () => {
    expect(polylineBounds([])).toBeNull()
    expect(polylineBounds([point(0)])).toBeNull()
  })

  it('returns null for a zero-extent track (identical repeated points)', () => {
    const p = point(0)
    expect(polylineBounds([p, { ...p }, { ...p }])).toBeNull()
  })

  it('returns min/max over all points', () => {
    const pts = [point(0), point(5), point(2)]
    const bounds = polylineBounds(pts)
    expect(bounds?.minLat).toBeCloseTo(3.1, 10)
    expect(bounds?.maxLat).toBeCloseTo(3.1005, 10)
    expect(bounds?.minLon).toBeCloseTo(101.6, 10)
    expect(bounds?.maxLon).toBeCloseTo(101.601, 10)
  })
})

// ── drawRunCard ─────────────────────────────────────────────────────────────

describe('drawRunCard', () => {
  let ctx: Record<string, unknown>
  let canvas: HTMLCanvasElement
  let restore: () => void

  beforeEach(() => {
    // jsdom has no real 2D context — stub it like the smoke tests need.
    ctx = {
      clearRect: vi.fn(),
      fillText: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      stroke: vi.fn(),
    }
    canvas = document.createElement('canvas')
    const spy = vi.spyOn(canvas, 'getContext').mockReturnValue(ctx as unknown as CanvasRenderingContext2D)
    restore = () => spy.mockRestore()
  })

  afterEach(() => restore())

  const statsInput = {
    distanceKm: 5.02,
    durationSec: 1595,
    paceMinKm: 5.3,
    primaryColor: '#199a9d',
  }

  it('clears the canvas and draws the three stat labels/values', () => {
    drawRunCard(canvas, statsInput)
    expect(canvas.width).toBe(1080)
    expect(canvas.height).toBe(1350)
    expect(ctx.clearRect).toHaveBeenCalledWith(0, 0, 1080, 1350)
    const texts = (ctx.fillText as ReturnType<typeof vi.fn>).mock.calls.map((c) => c[0])
    expect(texts).toEqual(expect.arrayContaining(['Distance', 'Pace', 'Time', '5.02 km', '5:18 /km', '26m 35s']))
  })

  it('renders stats-only without a route when gpsPoints are absent (manual entry)', () => {
    drawRunCard(canvas, statsInput)
    expect(ctx.stroke).not.toHaveBeenCalled()
    expect(ctx.fillText).toHaveBeenCalled()
  })

  it('skips the route silently for < 2 points or a zero-extent track', () => {
    expect(() => drawRunCard(canvas, { ...statsInput, gpsPoints: [] })).not.toThrow()
    expect(() => drawRunCard(canvas, { ...statsInput, gpsPoints: [point(0)] })).not.toThrow()
    const frozen = point(0)
    expect(() => drawRunCard(canvas, { ...statsInput, gpsPoints: [frozen, { ...frozen }] })).not.toThrow()
    expect(ctx.stroke).not.toHaveBeenCalled()
  })

  it('strokes the route in the primary color with round cap/join', () => {
    drawRunCard(canvas, { ...statsInput, gpsPoints: [point(0), point(1), point(2)] })
    expect(ctx.strokeStyle).toBe('#199a9d')
    expect(ctx.lineWidth).toBe(20)
    expect(ctx.lineCap).toBe('round')
    expect(ctx.lineJoin).toBe('round')
    expect(ctx.stroke).toHaveBeenCalledTimes(1)
  })

  it('downsamples before iterating: 5000 points never produce more strokes than the cap', () => {
    const pts = Array.from({ length: 5000 }, (_, i) => point(i))
    drawRunCard(canvas, { ...statsInput, gpsPoints: pts })
    expect((ctx.lineTo as ReturnType<typeof vi.fn>).mock.calls.length).toBeLessThanOrEqual(200)
  })
})

// ── Export helpers ──────────────────────────────────────────────────────────

describe('cardToBlob', () => {
  it('resolves with the PNG blob from canvas.toBlob', async () => {
    const blob = new Blob(['png'], { type: 'image/png' })
    const canvas = {
      toBlob: (cb: (b: Blob | null) => void) => cb(blob),
    } as unknown as HTMLCanvasElement
    await expect(cardToBlob(canvas)).resolves.toBe(blob)
  })

  it('rejects when toBlob yields null', async () => {
    const canvas = { toBlob: (cb: (b: Blob | null) => void) => cb(null) } as unknown as HTMLCanvasElement
    await expect(cardToBlob(canvas)).rejects.toThrow()
  })
})

// ── uploadRunCard ───────────────────────────────────────────────────────────

const { uploadMock } = vi.hoisted(() => ({ uploadMock: vi.fn() }))

vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({ storage: { from: () => ({ upload: uploadMock }) } }),
}))

describe('uploadRunCard', () => {
  beforeEach(() => uploadMock.mockReset())

  it('uploads the PNG to run-cards/<runnerId>/<runLogId>.png without upsert', async () => {
    uploadMock.mockResolvedValue({ error: null })
    const blob = new Blob(['png'], { type: 'image/png' })
    await uploadRunCard('runner-1', 'run-2', blob)
    // upsert must stay off: PG 17.6 here rejects storage's ON CONFLICT DO
    // UPDATE path under RLS (engine bug) — plain inserts are the only path.
    expect(uploadMock).toHaveBeenCalledWith('runner-1/run-2.png', blob, {
      upsert: false,
      contentType: 'image/png',
    })
  })

  it('throws on storage errors', async () => {
    uploadMock.mockResolvedValue({ error: { message: 'too large' } })
    await expect(uploadRunCard('r', 'x', new Blob())).rejects.toThrow('too large')
  })
})
