/**
 * Saved ranks cover a whole event. In a list narrowed to one category or
 * gender, number the rows again from 1 within each event; equal saved ranks
 * stay equal. Rows must already be ordered by rank.
 */
export function rankWithinFilter<T extends { event_id: string; rank: number }>(rows: T[]): T[] {
  const byEvent = new Map<string, { count: number; savedRank: number; shownRank: number }>()
  return rows.map((row) => {
    const seen = byEvent.get(row.event_id) ?? { count: 0, savedRank: Number.NaN, shownRank: 0 }
    const count = seen.count + 1
    const shownRank = row.rank === seen.savedRank ? seen.shownRank : count
    byEvent.set(row.event_id, { count, savedRank: row.rank, shownRank })
    return { ...row, rank: shownRank }
  })
}
