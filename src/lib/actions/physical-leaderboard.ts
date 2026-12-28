'use server'

import { revalidatePath } from 'next/cache'
import { requireAuth } from '@/lib/auth/requireUser'
import { getUserRole } from '@/lib/auth/requireRole'
import { leaderboardVersion } from '@/lib/physical-leaderboard-version'
import {
  MAX_DISTANCE_KM,
  MAX_FINISH_TIME_SEC,
  MAX_PHYSICAL_IMPORT_ROWS,
  MAX_RANK,
  type ImportMode,
  type PhysicalResultInput,
} from '@/lib/physical-leaderboard'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export type ImportLeaderboardActionResult =
  | { ok: true; count: number }
  | { ok: false; error: string; stale?: boolean }

export type SimpleActionResult =
  | { ok: true }
  | { ok: false; error: string }

type Supabase = Awaited<ReturnType<typeof requireAuth>>['supabase']

async function fetchSavedResults(supabase: Supabase, eventId: string) {
  const PAGE_SIZE = 1000
  const all: { id: string; bib_number: string | null }[] = []
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await supabase
      .from('physical_race_results')
      .select('id, bib_number')
      .eq('event_id', eventId)
      .order('id', { ascending: true })
      .range(from, from + PAGE_SIZE - 1)
    if (error) throw new Error(error.message)
    all.push(...(data ?? []))
    if ((data ?? []).length < PAGE_SIZE) return all
  }
}

async function requirePhysicalEventOwner(eventId: string) {
  if (!UUID_RE.test(eventId)) {
    return { ok: false as const, error: 'Invalid event ID.' }
  }

  const { supabase, user } = await requireAuth()
  const isAdmin = getUserRole(user) === 'admin'
  const organizerId = user.app_metadata?.organizer_id

  const { data: event, error } = await supabase
    .from('events')
    .select('id, organizer_id, event_type')
    .eq('id', eventId)
    .maybeSingle()

  if (error) {
    return { ok: false as const, error: error.message }
  }

  if (!event) {
    return { ok: false as const, error: 'Event not found.' }
  }

  if (!isAdmin && (typeof organizerId !== 'string' || event.organizer_id !== organizerId)) {
    return { ok: false as const, error: 'You are not authorized to manage this event leaderboard.' }
  }

  if (event.event_type === 'virtual') {
    return {
      ok: false as const,
      error: 'Manual leaderboard import is only available for physical run events.',
    }
  }

  return { ok: true as const, supabase, event }
}

function revalidateLeaderboardPaths(eventId: string) {
  revalidatePath(`/organizer/events/${eventId}/leaderboard`)
  revalidatePath(`/organizer/events/${eventId}`)
  revalidatePath('/runner/leaderboard')
}

export async function importPhysicalLeaderboardResults(
  eventId: string,
  input: {
    mode: ImportMode
    rows: PhysicalResultInput[]
    /** `leaderboardVersion` of the results the organizer was looking at. */
    seenVersion: string
  }
): Promise<ImportLeaderboardActionResult> {
  try {
    const auth = await requirePhysicalEventOwner(eventId)
    if (!auth.ok) return auth

    if (input.mode !== 'replace' && input.mode !== 'append') {
      return { ok: false, error: 'Invalid import mode.' }
    }

    if (!Array.isArray(input.rows) || input.rows.length === 0) {
      return { ok: false, error: 'Add at least one runner result before saving.' }
    }

    if (input.rows.length > MAX_PHYSICAL_IMPORT_ROWS) {
      return {
        ok: false,
        error: `Too many rows (${input.rows.length}). Maximum allowed is ${MAX_PHYSICAL_IMPORT_ROWS}.`,
      }
    }

    const sanitized = []
    for (let i = 0; i < input.rows.length; i += 1) {
      const row = input.rows[i]
      const rank = Number(row.rank)
      const runnerName = typeof row.runner_name === 'string' ? row.runner_name.trim() : ''

      if (!Number.isInteger(rank) || rank <= 0 || rank > MAX_RANK) {
        return {
          ok: false,
          error: `Row ${i + 1}: rank must be a positive integer (max ${MAX_RANK.toLocaleString()}).`,
        }
      }
      if (!runnerName) {
        return { ok: false, error: `Row ${i + 1}: runner name is required.` }
      }
      if (row.gender != null && row.gender !== 'M' && row.gender !== 'F') {
        return { ok: false, error: `Row ${i + 1}: gender must be M or F.` }
      }

      const finishTimeSec =
        row.finish_time_sec == null ? null : Math.round(Number(row.finish_time_sec))
      if (
        finishTimeSec != null &&
        (!Number.isFinite(finishTimeSec) || finishTimeSec <= 0 || finishTimeSec > MAX_FINISH_TIME_SEC)
      ) {
        return {
          ok: false,
          error: `Row ${i + 1}: finish time must be greater than 0 and at most 240 hours.`,
        }
      }

      const distanceKm = row.distance_km == null ? null : Number(row.distance_km)
      if (
        distanceKm != null &&
        (!Number.isFinite(distanceKm) || distanceKm <= 0 || distanceKm > MAX_DISTANCE_KM)
      ) {
        return {
          ok: false,
          error: `Row ${i + 1}: distance must be between 0.01 and ${MAX_DISTANCE_KM} km.`,
        }
      }

      sanitized.push({
        rank,
        bib_number: row.bib_number?.trim() || null,
        runner_name: runnerName,
        gender: row.gender ?? null,
        finish_time_sec: finishTimeSec,
        distance_km: distanceKm,
        registration_id:
          row.registration_id && UUID_RE.test(row.registration_id) ? row.registration_id : null,
        category_id: row.category_id && UUID_RE.test(row.category_id) ? row.category_id : null,
        category_name: row.category_name?.trim() || null,
      })
    }

    // Someone else may have saved results since this page was opened. The
    // database does not check this, so look again right before saving.
    const saved = await fetchSavedResults(auth.supabase, eventId)
    if (leaderboardVersion(saved) !== input.seenVersion) {
      return {
        ok: false,
        stale: true,
        error: 'The leaderboard changed after you opened this page. Nothing was saved. Check the latest results, then save again.',
      }
    }
    if (input.mode === 'append') {
      const savedBibs = new Set(saved.map((r) => r.bib_number?.trim().toLowerCase()).filter(Boolean))
      const repeated = sanitized.find((r) => r.bib_number && savedBibs.has(r.bib_number.toLowerCase()))
      if (repeated) {
        return {
          ok: false,
          error: `BIB ${repeated.bib_number} is already on the leaderboard. Nothing was saved.`,
        }
      }
    }

    const { data, error } = await auth.supabase.rpc('replace_physical_race_results', {
      p_event_id: eventId,
      p_rows: sanitized,
      p_mode: input.mode,
    })

    if (error) {
      return { ok: false, error: error.message }
    }

    revalidateLeaderboardPaths(eventId)
    return { ok: true, count: typeof data === 'number' ? data : sanitized.length }
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? e.message : 'Failed to save leaderboard results.',
    }
  }
}

export async function deletePhysicalLeaderboardEntry(
  eventId: string,
  resultId: string
): Promise<SimpleActionResult> {
  try {
    if (!UUID_RE.test(resultId)) {
      return { ok: false, error: 'Invalid result entry ID.' }
    }

    const auth = await requirePhysicalEventOwner(eventId)
    if (!auth.ok) return auth

    const { error } = await auth.supabase
      .from('physical_race_results')
      .delete()
      .eq('id', resultId)
      .eq('event_id', eventId)

    if (error) {
      return { ok: false, error: error.message }
    }

    revalidateLeaderboardPaths(eventId)
    return { ok: true }
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? e.message : 'Failed to delete leaderboard entry.',
    }
  }
}

export async function clearPhysicalLeaderboard(eventId: string): Promise<SimpleActionResult> {
  try {
    const auth = await requirePhysicalEventOwner(eventId)
    if (!auth.ok) return auth

    const { error } = await auth.supabase.rpc('replace_physical_race_results', {
      p_event_id: eventId,
      p_rows: [],
      p_mode: 'replace',
    })

    if (error) {
      return { ok: false, error: error.message }
    }

    revalidateLeaderboardPaths(eventId)
    return { ok: true }
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? e.message : 'Failed to clear leaderboard.',
    }
  }
}
