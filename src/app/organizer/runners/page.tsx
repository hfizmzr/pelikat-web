import { createClient } from '@/lib/supabase/server'
import { malaysiaToday } from '@/lib/event-dates'
import { isConfirmedStatus } from '@/lib/registration-status'
import { getSafeRunnerProfiles } from '@/lib/runner-profiles-safe'
import { ExportCsvButton } from '@/components/organizer/export-csv-button'
import { RunnerDirectoryTable, type Pill, type RunnerDirectoryRow } from '@/components/organizer/runner-directory-table'
import type { Metadata } from 'next'

export const metadata: Metadata = {
  title: 'Runners - Pelikat',
  description: 'View and manage runner registrations and BIB assignments across all your events',
}

const EXPORT_HEADERS = ['BIB Number', 'Runner Name', 'Event', 'Category', 'Payment Status', 'Checked In', 'Registration Date'] as const

// Shape of a many-to-one registration embed: OBJECT (or null), not an array.
type DirectoryRegistration = {
  id: string
  bib_number: string | null
  payment_status: string
  checked_in: boolean | null
  created_at: string
  runner_id: string | null
  guest_name: string | null
  events: { name: string | null; event_date: string | null; event_type: string | null } | null
  race_categories: { name: string | null; bib_prefix: string | null } | null
}

// Export completeness: page through ALL of the organizer's registrations
// (PostgREST range pagination) so the CSV includes every row, not just the
// first page. The UI table gets every row too, and caps what it draws.
async function fetchAllRegistrations(
  supabase: Awaited<ReturnType<typeof createClient>>,
  organizerId: string | undefined,
): Promise<DirectoryRegistration[]> {
  const PAGE_SIZE = 1000
  const all: DirectoryRegistration[] = []
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data } = await supabase
      .from('registrations')
      .select(`
        id, bib_number, payment_status, checked_in, created_at, runner_id, guest_name,
        events(id, name, event_date, event_type),
        race_categories(id, name, bib_prefix)
      `)
      .eq('organizer_id', organizerId)
      .order('created_at', { ascending: false })
      .range(from, from + PAGE_SIZE - 1)
    if (!data || data.length === 0) break
    all.push(...(data as unknown as DirectoryRegistration[]))
    if (data.length < PAGE_SIZE) break
  }
  return all
}

// ?filter= from the Overview's "Needs your attention" rows.
const FILTER_PILL: Record<string, Pill> = { pending: 'Pending', 'no-bib': 'No BIB' }

export default async function OrganizerRunnersPage({
  searchParams,
}: {
  searchParams?: Promise<{ filter?: string | string[] }>
}) {
  const filter = (await searchParams)?.filter
  const initialPill = typeof filter === 'string' ? FILTER_PILL[filter] : undefined
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  const organizerId = user?.app_metadata?.organizer_id

  // One paginated fetch serves BOTH consumers. The table filters the complete
  // set before its display cap: the oldest unpaid entries are the ones a
  // newest-100 cut would lose.
  const allRegistrations = await fetchAllRegistrations(supabase, organizerId)

  // Runner names resolve for BOTH the table and the full export set.
  // Invited guests without an account have no profile, only guest_name.
  const profileById = await getSafeRunnerProfiles(
    supabase,
    allRegistrations.map(reg => reg.runner_id)
  )

  const today = malaysiaToday()
  const rows: RunnerDirectoryRow[] = allRegistrations.map((r) => {
    const profile = profileById.get(r.runner_id ?? '')
    return {
      id: r.id,
      bib_number: r.bib_number,
      payment_status: r.payment_status,
      runnerName: profile?.full_name || r.guest_name || null,
      eventName: r.events?.name ?? null,
      categoryName: r.race_categories?.name ?? null,
      bibPrefix: r.race_categories?.bib_prefix ?? null,
      isVirtual: r.events?.event_type === 'virtual',
      isUpcoming: (r.events?.event_date ?? '') >= today,
    }
  })

  const total = rows.length
  const paid = rows.filter(r => isConfirmedStatus(r.payment_status)).length
  const pending = rows.filter(r => r.payment_status === 'pending').length
  const withBib = rows.filter(r => r.bib_number).length

  // Audit #8: Export CSV was dead — reuse the admin export pattern
  // (rowsToCsv + Blob download, via the shared ExportCsvButton).
  // CodeRabbit fix: export reads the FULL paginated set (fetchAllRegistrations),
  // not the display-capped page — a 101st registration must still export.
  const exportRows = allRegistrations.map((r) => {
    const profile = profileById.get(r.runner_id ?? '')
    return [
      r.bib_number || '',
      profile?.full_name || r.guest_name || 'Unknown',
      r.events?.name || '',
      r.race_categories?.name || '',
      r.payment_status,
      r.checked_in ? 'YES' : 'NO',
      new Date(r.created_at).toISOString(),
    ] as const
  })

  return (
    <div className="mx-auto w-full max-w-[1440px] px-4 py-8 sm:px-8">
      <div className="flex flex-col gap-6">
        <div className="flex flex-col justify-between gap-4 md:flex-row md:items-end">
          <div>
            <h1 className="text-[28px] leading-9 font-medium text-foreground">Runners</h1>
            <p className="mt-1 text-[14px] text-muted-foreground">Registrations and bib numbers across your events</p>
          </div>
          <ExportCsvButton filename={`runners-${new Date().toISOString().slice(0, 10)}.csv`} headers={EXPORT_HEADERS} rows={exportRows}>
            Export CSV
          </ExportCsvButton>
        </div>

        <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
          {[
            { label: 'Runners', value: total },
            { label: 'Confirmed', value: paid },
            { label: 'Pending payment', value: pending },
            { label: 'Bibs assigned', value: withBib },
          ].map(s => (
            <div key={s.label} className="rounded-xl border border-border bg-card p-5">
              <p className="text-[13px] text-muted-foreground">{s.label}</p>
              <p className="mt-2 text-[28px] leading-none font-medium tabular-nums text-foreground">{s.value.toLocaleString()}</p>
            </div>
          ))}
        </div>

        <RunnerDirectoryTable rows={rows} initialPill={initialPill} upcomingOnly={!!initialPill} />
      </div>
    </div>
  )
}
