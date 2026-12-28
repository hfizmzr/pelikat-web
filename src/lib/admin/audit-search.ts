/** Lowest and highest uuid starting with `hex` (8 to 32 hex digits, no dashes). */
function uuidRange(hex: string): [string, string] {
  const format = (h: string) => `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
  return [format(hex.padEnd(32, '0')), format(hex.padEnd(32, 'f'))]
}

/**
 * PostgREST `or` filter for the audit log search box, or null when it is empty.
 * Matches the action, the actor's name or email, and the start of an actor or
 * target ID (the table shows the first 8 characters of a target).
 */
export function auditSearchFilter(search: string): string | null {
  const term = search.trim()
  if (!term) return null

  // Case-insensitive regex with special characters escaped. Not `ilike`:
  // PostgREST reads every * there as a wildcard. The table shows
  // "payout batch" for payout_batch, so a space also matches an underscore.
  const pattern = term.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&').replace(/\s+/g, '[ _]')
  // Then quote the value, so commas and brackets are not read as syntax.
  const quoted = `"${pattern.replace(/[\\"]/g, '\\$&')}"`
  const parts = ['action', 'actor_name', 'actor_email'].map((column) => `${column}.imatch.${quoted}`)

  const hex = term.replace(/-/g, '').toLowerCase()
  if (/^[0-9a-f]{8,32}$/.test(hex)) {
    const [low, high] = uuidRange(hex)
    for (const column of ['target_id', 'actor_id']) {
      parts.push(`and(${column}.gte.${low},${column}.lte.${high})`)
    }
  }
  return parts.join(',')
}
