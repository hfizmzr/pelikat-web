import { StatusTag } from '@/components/ui/status-tag'
import { Users } from "lucide-react"
import { createClient } from '@/lib/supabase/server'
import QRCode from 'qrcode'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { fetchDjangoApi } from '@/lib/django'
import { BibActionButtons } from '@/components/events/bib-action-buttons'
import { TopBar } from '@/components/app/top-bar'
import { RaceBib } from '@/components/runner/race-bib'
import { SaveBibOffline } from '@/components/runner/save-bib-offline'
import { RaceDayScheduleCard } from '@/components/runner/race-day-schedule-card'
import { Button } from '@/components/ui/button'
import { EventThemeScope } from '@/components/theme/event-theme-scope'
import { BIB_QR_MARK } from '@/lib/bib-cache'
import { formatDay } from '@/lib/event-dates'
import { getSurfaceTheme } from '@/lib/theme/surface'
import { resolveLabels } from '@/lib/theme/labels'
import type { Metadata } from 'next'

/** Static fallback entry — the default title when the event row is
 * inaccessible (unauthenticated and/or hidden draft). */
const FALLBACK_TITLE = 'Digital BIB - Pelikat'

/** Simple inline generateMetadata (Task 4 keep-it-trivial ruling): title from
 * the fetched event name + its themed bib label. Reads the event row again
 * through the anon client (Next's standard separate-metadata fetch); a hidden
 * or failed read degrades to the static title — no service-role here. */
export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>
}): Promise<Metadata> {
  const { id } = await params
  try {
    const supabase = await createClient()
    const { data: event } = await supabase
      .from('events')
      .select('id, name, theme_preset_id, theme_config')
      .eq('id', id)
      .maybeSingle()
    if (!event) return { title: FALLBACK_TITLE }
    const themedLabels = (await getSurfaceTheme(event, supabase))?.labels ?? null
    const bibLabel = (themedLabels ?? resolveLabels(null)).bib_label
    return { title: `${event.name} - ${bibLabel} - Pelikat` }
  } catch {
    return { title: FALLBACK_TITLE }
  }
}

export default async function RunnerBibPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const [{ id }, supabase] = await Promise.all([
    params,
    createClient(),
  ])

  const { data: { user } } = await supabase.auth.getUser()

  const { data: profile } = await supabase
    .from('runner_profiles')
    .select('id, full_name')
    .eq('user_id', user?.id)
    .single()

  const [{ data: registration }, { data: event }] = await Promise.all([
    supabase
      .from('registrations')
      .select('*, events(*), race_categories(*)')
      .eq('event_id', id)
      .eq('runner_id', profile?.id)
      .single(),
    supabase
      .from('events')
      .select('id, name, event_date, location, start_time, flag_off_time, cutoff_time, theme_preset_id, theme_config')
      .eq('id', id)
      .single(),
  ])

  if (!registration || !event) {
    notFound()
  }

  // P3 Task 3/4 contract: text labels resolve explicitly here (the scope below
  // is CSS-vars-only); labels null → resolveLabels(null) = the full platform
  // fallback map. Double-resolve with EventThemeScope is the accepted P3 data
  // flow for server components.
  const themedLabels = (await getSurfaceTheme(event, supabase))?.labels ?? null
  const labels = themedLabels ?? resolveLabels(null)

  const isCheckedIn = Boolean(registration.checked_in)
  const checkedInAt = isCheckedIn && registration.checked_in_at
    ? new Date(registration.checked_in_at).toLocaleString('en-MY', {
        timeZone: 'Asia/Kuala_Lumpur',
        day: 'numeric',
        month: 'short',
        hour: 'numeric',
        minute: '2-digit',
      })
    : null

  let qrSvg: string | null = null
  let qrError: string | null = null

  try {
    const response = await fetchDjangoApi('/ai/qr/sign', {
      method: 'POST',
      body: JSON.stringify({
        runner_id: profile?.id,
        event_id: id,
        bib_number: registration.bib_number,
      }),
    })

    const qrPayload = typeof response.qr_payload === 'string' ? response.qr_payload : null
    if (!qrPayload) {
      qrError = 'Secure QR code could not be generated.'
    } else {
      qrSvg = await QRCode.toString(qrPayload, {
        type: 'svg',
        width: 220,
        margin: 1,
        color: { dark: isCheckedIn ? '#16a34a' : '#0f172a', light: '#ffffff' },
      })
    }
  } catch {
    qrError = 'Secure QR service is unavailable.'
  }

  return (
    // P3 Task 4: the bib pass joins the themed surfaces — scope carries the
    // --et-* vars/fonts (CSS-vars-only; unthemed events render children
    // unwrapped, zero DOM change).
    <EventThemeScope event={event}>
      <div className="flex w-full flex-col">
        {/* Without its QR code the page is no use offline: keep the last good copy. */}
        {qrSvg && <SaveBibOffline path={`/runner/events/${id}/bib`} />}
        <TopBar href={`/runner/events/${id}`} title={labels.bib_label} backLabel="Back to race details" />

        <div className="flex w-full flex-col gap-4 px-5 pt-1 pb-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            {isCheckedIn ? (
              <>
                <StatusTag tone="success">Checked in</StatusTag>
                {checkedInAt && <span className="text-sm text-muted-foreground">Scanned at {checkedInAt}</span>}
              </>
            ) : (
              <StatusTag tone="primary">Ready to scan at kit collection</StatusTag>
            )}
          </div>

          <RaceBib
            eventName={event.name}
            bandNote={formatDay(event.event_date, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}
            label={labels.bib_label}
            bib={registration.bib_number}
          >
            <p className="mt-3 text-[17px] font-semibold">{profile?.full_name}</p>
            <p className="text-[15px]">{registration.race_categories?.name}</p>
            <div className="mt-4 border-t border-dashed border-[oklch(0.2_0.01_240/0.25)] pt-4">
              {qrSvg ? (
                <div {...{ [BIB_QR_MARK]: '' }} className="mx-auto w-fit max-w-full rounded-xl bg-white p-2">
                  <div dangerouslySetInnerHTML={{ __html: qrSvg }} />
                </div>
              ) : (
                <div className="mx-auto flex size-[220px] max-w-full items-center justify-center rounded-xl border border-dashed border-[oklch(0.2_0.01_240/0.4)] px-4 text-[15px]">
                  {qrError}
                </div>
              )}
            </div>
          </RaceBib>

          <BibActionButtons
            bibNumber={registration.bib_number}
            eventName={event.name}
            bibLabel={labels.bib_label}
          />

          <Button asChild variant="outline" size="lg">
            <Link href={`/runner/events/${id}/bib/consent`}>
              <Users aria-hidden="true" />
              Generate proxy collection code
            </Link>
          </Button>

          <section className="rounded-3xl bg-card p-5">
            <h2 className="mb-3 text-lg leading-snug font-semibold">On race morning</h2>
            <ol className="list-outside list-decimal space-y-1.5 pl-5 text-[15px] text-muted-foreground">
              <li>Show this QR code at the check-in counter on race day.</li>
              <li>Ensure your screen brightness is turned up.</li>
              <li>Take a screenshot as a backup.</li>
            </ol>
          </section>

          {/* FR-54: same schedule source as the event detail page (migration 092) */}
          <RaceDayScheduleCard
            startTime={(event.start_time as string | null) ?? null}
            flagOffTime={(event.flag_off_time as string | null) ?? null}
            cutoffTime={(event.cutoff_time as string | null) ?? null}
          />
        </div>
      </div>
    </EventThemeScope>
  )
}
