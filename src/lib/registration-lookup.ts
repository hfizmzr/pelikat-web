import type { PostgrestError, SupabaseClient } from '@supabase/supabase-js'

export type BibRegRow = { id?: string; runner_id: string | null; bib_number: string | null }

/** Match the text literally: % and _ are wildcards in ILIKE, \ is its escape. */
function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&')
}

/**
 * BIB lookup with case-insensitive fallback: exact match first, then ilike.
 * Single source for the REPC check-in and photo-confirm flows.
 */
export async function findRegistrationByBibLoose(
  supabase: SupabaseClient,
  eventId: string,
  bibNumber: string,
  select: string
): Promise<{ data: BibRegRow | null; error: PostgrestError | null }> {
  const exact = await supabase
    .from('registrations')
    .select(select)
    .eq('event_id', eventId)
    .eq('bib_number', bibNumber)
    .maybeSingle()

  // PostgREST also reads * as a wildcard and has no escape for it.
  if (exact.data || exact.error || bibNumber.includes('*')) {
    return { data: exact.data as BibRegRow | null, error: exact.error }
  }

  const loose = await supabase
    .from('registrations')
    .select(select)
    .eq('event_id', eventId)
    .ilike('bib_number', escapeLike(bibNumber))
    .maybeSingle()

  return { data: loose.data as BibRegRow | null, error: loose.error }
}
