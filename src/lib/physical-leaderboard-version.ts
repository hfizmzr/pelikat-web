import { createHash } from 'node:crypto'

/**
 * Short code for a set of saved results. Results are only ever added or
 * removed, never edited, so the same IDs mean the same leaderboard.
 */
export function leaderboardVersion(results: { id: string }[]): string {
  return createHash('sha256').update(results.map((r) => r.id).sort().join(',')).digest('hex')
}
