import { HeroCard } from '@/components/app/hero-card'
import { ListRow } from '@/components/app/list-row'
import { TopBar } from '@/components/app/top-bar'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Progress } from '@/components/ui/progress'
import { StatusTag } from '@/components/ui/status-tag'
import { CalendarDays, Check, CreditCard, Footprints, Images, MapPin, QrCode, ShoppingBag, Smartphone, Trophy } from "lucide-react"
import { createClient } from '@/lib/supabase/server'
import { daysUntil, formatDay } from '@/lib/event-dates'
import { isConfirmedStatus } from '@/lib/registration-status'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { RunnerRegistrationActions } from '@/components/events/runner-registration-actions'
import { CancelRegistrationButton } from '@/components/events/cancel-registration-button'
import { VirtualCertificateButton } from '@/components/gamification/virtual-certificate-button'
import { RaceDayScheduleCard } from '@/components/runner/race-day-schedule-card'
import { EventThemeScope } from '@/components/theme/event-theme-scope'
import { getSurfaceTheme } from '@/lib/theme/surface'
import { resolveLabels } from '@/lib/theme/labels'
import { fetchOrganizerName } from '@/lib/supabase/safe-name'
import type { Metadata } from 'next'

export const metadata: Metadata = {
  title: 'Event details - Pelikat',
  description: 'View event details and register for races',
}

interface RaceCategory {
  id: string
  name: string
  gender: string | null
  min_age: number | null
  max_age: number | null
  price: number | null
  max_slots: number | null
}

export default async function RunnerEventDetailPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const [{ id }, supabase] = await Promise.all([
    params,
    createClient(),
  ])

  const { data: { user } } = await supabase.auth.getUser()

  const [{ data: profile }, { data: event }] = await Promise.all([
    supabase
      .from('runner_profiles')
      .select('id, t_shirt_size, full_name, emergency_contact_name, emergency_contact_phone, dob, gender, phone, ic_encrypted, ic_document_path')
      .eq('user_id', user?.id)
      .single(),
    supabase
      .from('events')
      .select('*, organizers(name), race_categories(*)')
      .eq('id', id)
      .single(),
  ])

  if (!event) {
    notFound()
  }

  // Post-visibility only (safe-name contract): the event row loaded through the
  // RLS client, so a hidden draft never reaches the service-role read below.
  // Shortcut: the joined name (owners/admins can read organizers) wins; the
  // service fetch only fills the runner path where RLS hides organizers.
  const themedLabels = (await getSurfaceTheme(event, supabase))?.labels ?? null
  const labels = themedLabels ?? resolveLabels(null)
  const organizerName =
    (event.organizers?.name as string | undefined) ||
    (await fetchOrganizerName(event.organizer_id)) ||
    'Unknown organizer'

  const { data: registration } = await supabase
    .from('registrations')
    .select('*, race_categories(*)')
    .eq('event_id', id)
    .eq('runner_id', profile?.id)
    .single()

  const isRegistered = !!registration
  const isVirtual = (event.event_type as string | null) === 'virtual'

  // "Open" = published AND inside the reg window (null/absent bounds stay
  // open). Same derivation as the public /events/[slug] page — the
  // register_for_event RPC (058) rejects out-of-window submits with a 400,
  // so gate the CTA here before any submit is attempted.
  const now = new Date()
  const registrationOpen =
    event.status === 'published' &&
    (event.reg_open == null || new Date(event.reg_open) <= now) &&
    (event.reg_close == null || new Date(event.reg_close) >= now)

  // Virtual run progress: logged distance for this event vs target
  const { data: myLogs } = isVirtual && isRegistered
    ? await supabase.from('run_logs').select('distance_km').eq('event_id', id).eq('runner_id', profile?.id)
    : { data: null }
  const loggedKm = (myLogs ?? []).reduce((acc, l) => acc + Number(l.distance_km || 0), 0)
  const targetKm = Number(event.target_distance_km || 0)
  const raceCategories = (event.race_categories ?? []) as RaceCategory[]
  const days = daysUntil(event.event_date)
  const confirmed = isRegistered && isConfirmedStatus(registration.payment_status)
  const unpaid =
    isRegistered && !isConfirmedStatus(registration.payment_status) && registration.payment_status !== 'refunded'

  const registrationSection = (
    <section aria-labelledby="my-registration" className="flex flex-col gap-2.5">
      <h2 id="my-registration" className="text-lg leading-snug font-semibold">My registration</h2>

      {isRegistered ? (
        <Card className="gap-5 p-5">
          <div className="flex items-center gap-3.5">
            <span
              aria-hidden="true"
              className={`flex size-11 shrink-0 items-center justify-center rounded-[14px] ${
                confirmed ? 'bg-secondary text-secondary-foreground' : 'bg-attention text-attention-foreground'
              }`}
            >
              {confirmed ? <Check className="size-5" strokeWidth={2.4} /> : <CreditCard className="size-5" />}
            </span>
            <div className="min-w-0">
              <p className="text-[17px] leading-snug font-semibold">
                {confirmed ? <>You&apos;re registered</> : unpaid ? 'Your entry is not confirmed yet' : 'Your entry was refunded'}
              </p>
              <p className="text-sm text-muted-foreground">
                {confirmed
                  ? 'See you at the start line'
                  : unpaid
                    ? 'Finish the step below to keep your place'
                    : 'You are no longer in this race'}
              </p>
            </div>
          </div>

          <dl className="flex flex-col gap-2.5 text-[15px]">
            {!isVirtual && (
              <div className="flex items-center justify-between gap-3">
                <dt className="text-muted-foreground">{labels.bib_label}</dt>
                <dd className={registration.bib_number ? 'font-mono text-lg font-semibold' : 'text-right'}>
                  {registration.bib_number || 'Not assigned yet'}
                </dd>
              </div>
            )}
            <div className="flex items-center justify-between gap-3">
              <dt className="text-muted-foreground">Category</dt>
              <dd className="text-right font-semibold">{registration.race_categories?.name}</dd>
            </div>
            <div className="flex items-center justify-between gap-3">
              <dt className="text-muted-foreground">Payment status</dt>
              <dd><StatusTag status={registration.payment_status} /></dd>
            </div>
          </dl>

          {isVirtual && targetKm > 0 && (
            <div>
              <div className="mb-2 flex items-baseline justify-between gap-3 text-[15px]">
                <span id="distance-progress" className="text-muted-foreground">Progress</span>
                <span className="font-semibold tabular-nums">
                  {loggedKm.toFixed(1)} / {targetKm} km
                </span>
              </div>
              <Progress
                aria-labelledby="distance-progress"
                value={Math.min(100, Math.round((loggedKm / targetKm) * 100))}
                className="bg-muted"
              />
            </div>
          )}

          {/* A refund keeps the bib number, but the runner is out of the race. */}
          {(confirmed || unpaid) && (
            <div className="flex flex-col gap-2">
              {unpaid && (
                <Button asChild size="lg" className="w-full">
                  <Link href={`/runner/events/${event.id}/payment`}>
                    <CreditCard aria-hidden="true" />
                    {registration.race_categories?.price != null && Number(registration.race_categories.price) === 0
                      ? 'Confirm free registration'
                      : 'Complete payment'}
                  </Link>
                </Button>
              )}
              {/* Organizers can set these two labels (up to 40 characters), so they may wrap. */}
              {!isVirtual && registration.bib_number && (
                <Button asChild size="lg" variant={unpaid ? 'secondary' : 'default'} className="h-auto min-h-12 w-full py-2 whitespace-normal">
                  <Link href={`/runner/events/${event.id}/bib`}>
                    <QrCode aria-hidden="true" />
                    <span className="min-w-0 text-center wrap-break-word">View {labels.bib_label}</span>
                  </Link>
                </Button>
              )}
              {isVirtual && (
                <Button asChild size="lg" variant={unpaid ? 'secondary' : 'default'} className="h-auto min-h-12 w-full py-2 whitespace-normal">
                  <Link href={`/runner/run-log?event=${event.id}`}>
                    <Footprints aria-hidden="true" />
                    <span className="min-w-0 text-center wrap-break-word">{labels.run_label}</span>
                  </Link>
                </Button>
              )}
              {isVirtual && targetKm > 0 && loggedKm >= targetKm && (
                <VirtualCertificateButton eventId={event.id} />
              )}
            </div>
          )}
        </Card>
      ) : registrationOpen ? (
        <RunnerRegistrationActions
          eventId={event.id}
          eventName={event.name}
          isVirtual={isVirtual}
          categories={raceCategories}
          hasRunnerProfile={!!profile}
          runner={{
            name: profile?.full_name ?? null,
            email: user?.email ?? null,
            tShirtSize: profile?.t_shirt_size ?? null,
            emergencyContactName: profile?.emergency_contact_name ?? null,
            emergencyContactPhone: profile?.emergency_contact_phone ?? null,
            dob: profile?.dob ?? null,
            gender: profile?.gender ?? null,
            phone: profile?.phone ?? null,
            icOnFile: !!(profile?.ic_encrypted || profile?.ic_document_path),
          }}
        />
      ) : (
        // Closed unregistered: 045 rejects new registrations (RPC also
        // rejects out-of-window submits with a 400 — this card is the
        // upfront gate), so no CTA — neutral card instead. Registered
        // runners keep their view above.
        <Card className="p-5">
          <p className="text-[15px] text-muted-foreground">Registration is closed for this event.</p>
        </Card>
      )}
    </section>
  )

  return (
    <EventThemeScope event={event} showAssets>
      <div className="flex w-full flex-col">
        <TopBar href="/runner/events" title="Race details" backLabel="Back to events" as="p" />

        <div className="flex flex-col gap-6 px-5 pt-1 pb-6">
          <HeroCard tone="event" aria-labelledby="event-name" className="p-5">
            {isVirtual && (
              <p className="mb-3 inline-flex min-h-7 items-center gap-1.5 rounded-full border border-current px-3 text-sm font-medium">
                <Smartphone aria-hidden="true" className="size-4" />
                Virtual run
              </p>
            )}
            <h1 id="event-name" className="text-[28px] leading-tight font-semibold text-balance wrap-break-word">
              {event.name}
            </h1>
            {days >= 0 && (
              <p className="mt-1 text-[17px] font-semibold">
                {days === 0 ? 'Today' : `${days} ${days === 1 ? 'day' : 'days'} to go`}
              </p>
            )}
            <ul className="mt-5 flex flex-col gap-2 text-[15px]">
              <li className="flex gap-2.5">
                <CalendarDays aria-hidden="true" className="mt-px size-5 shrink-0" />
                {formatDay(event.event_date, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
              </li>
              {event.location && (
                <li className="flex gap-2.5">
                  <MapPin aria-hidden="true" className="mt-px size-5 shrink-0" />
                  <span className="min-w-0 wrap-break-word">{event.location}</span>
                </li>
              )}
            </ul>
          </HeroCard>

          {/* Registered runners come here for their entry; others read first, then register. */}
          {isRegistered && registrationSection}

          <RaceDayScheduleCard
            startTime={(event.start_time as string | null) ?? null}
            flagOffTime={(event.flag_off_time as string | null) ?? null}
            cutoffTime={(event.cutoff_time as string | null) ?? null}
          />

          <section aria-labelledby="about-race" className="flex flex-col gap-1.5">
            <h2 id="about-race" className="text-lg leading-snug font-semibold">About the race</h2>
            <p className="text-[15px] leading-relaxed text-pretty wrap-break-word text-muted-foreground">
              {event.description || 'No description available for this event.'}
            </p>
            <p className="text-sm text-muted-foreground">
              Organized by <span className="font-semibold text-foreground">{organizerName}</span>
            </p>
          </section>

          {!isRegistered && registrationSection}

          {isRegistered && (
            <Card className="gap-0 px-2 py-2">
              <ListRow icon={ShoppingBag} title="Event merch" href={`/runner/merch?event=${event.id}`} />
              {!isVirtual && <ListRow icon={Images} title="Event photos" href={`/runner/events/${event.id}/gallery`} />}
              <ListRow icon={Trophy} title="Event leaderboard" href={`/runner/leaderboard?event_id=${event.id}`} />
            </Card>
          )}

          {/* Never offer cancellation for a refunded or past race, which are records to keep. */}
          {(confirmed || unpaid) && days >= 0 && !registration.checked_in && (
            <CancelRegistrationButton eventId={event.id} isPaid={registration.payment_status === 'paid'} />
          )}
        </div>
      </div>
    </EventThemeScope>
  )
}
