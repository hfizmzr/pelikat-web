import { describe, expect, it } from 'vitest'
import { rankWithinFilter } from '@/lib/leaderboard-rank'

const ranks = (rows: [string, number][]) =>
  rankWithinFilter(rows.map(([event_id, rank]) => ({ event_id, rank }))).map((r) => r.rank)

describe('rankWithinFilter', () => {
  it('numbers a narrowed list from 1', () => {
    expect(ranks([['a', 4], ['a', 5], ['a', 7]])).toEqual([1, 2, 3])
  })
  it('keeps ties equal and skips the next place', () => {
    expect(ranks([['a', 4], ['a', 4], ['a', 6]])).toEqual([1, 1, 3])
  })
  it('counts each event separately, even when mixed', () => {
    expect(ranks([['a', 2], ['b', 2], ['a', 3], ['b', 5]])).toEqual([1, 1, 2, 2])
  })
})
