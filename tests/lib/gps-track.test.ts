// Covers: FR-63 (GPS route) — parts that were not recorded are neither drawn nor counted

import { describe, it, expect } from 'vitest'
import { isLostPart, splitAtGaps, type GpsPoint } from '@/lib/gps-track'
import { simplifyPoints } from '@/lib/run-card'

const at = (lat: number, sec: number, gap?: GpsPoint['gap']): GpsPoint => ({
  lat,
  lon: 101.6,
  ts: sec * 1000,
  ...(gap ? { gap } : {}),
})

describe('isLostPart', () => {
  it('needs both a long silence and a real move', () => {
    expect(isLostPart(at(3.1, 0), at(3.11, 40), true)).toBe(true)
    // Standing still at a traffic light.
    expect(isLostPart(at(3.1, 0), at(3.1001, 60), true)).toBe(false)
    // Moving fast with GPS on.
    expect(isLostPart(at(3.1, 0), at(3.101, 5), true)).toBe(false)
  })

  it('allows slow GPS updates while the page is open', () => {
    expect(isLostPart(at(3.1, 0), at(3.101, 30), false)).toBe(false)
    expect(isLostPart(at(3.1, 0), at(3.11, 120), false)).toBe(true)
  })
})

describe('splitAtGaps', () => {
  it('starts a new stretch at each gap', () => {
    const pts = [at(3.1, 0), at(3.101, 1), at(3.11, 60, 'lost'), at(3.111, 61), at(3.12, 90, 'paused')]
    expect(splitAtGaps(pts).map((part) => part.length)).toEqual([2, 2, 1])
  })

  it('keeps a track without gaps, such as an older run, in one piece', () => {
    expect(splitAtGaps([at(3.1, 0), at(3.2, 900)])).toHaveLength(1)
    expect(splitAtGaps([])).toEqual([])
  })
})

describe('simplifyPoints with gaps', () => {
  it('keeps a gap wherever it falls, also when its point is dropped', () => {
    for (const total of [300, 401, 1000]) {
      for (let g = 1; g < total; g++) {
        const pts = Array.from({ length: total }, (_, i) => at(3 + i / 1e4, i, i === g ? 'lost' : undefined))
        const out = simplifyPoints(pts)
        expect(out.length).toBeLessThanOrEqual(200)
        expect(splitAtGaps(out), `gap at ${g} of ${total}`).toHaveLength(2)
      }
    }
  })
})
