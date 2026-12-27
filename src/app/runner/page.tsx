import { Check, ChevronRight, CreditCard, Footprints, Hash, Package, Shield, ShoppingBag, Trophy, type LucideIcon } from "lucide-react"
import { createClient } from '@/lib/supabase/server'
import { HeroCard } from '@/components/app/hero-card'
import { ListRow } from '@/components/app/list-row'
import { StatTile } from '@/components/app/stat-tile'
import { NotificationBell } from '@/components/notifications/notification-bell'
import { RaceBib } from '@/components/runner/race-bib'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { daysUntil, formatDay } from '@/lib/event-dates'
import { isConfirmedStatus } from '@/lib/registration-status'
import {
  isVirtualRace,
  raceSteps,
  stepsHeading,
  upcomingRaces,
  type HomeRegistration,
  type RaceStep,
  type UpcomingRace,
} from '@/lib/runner-home'
import { cn } from '@/lib/utils'
import Link from 'next/link'
import type { Metadata } from 'next'

export const metadata: Metadata = {
  title: 'Home - Pelikat',
  description: 'Your runner dashboard with events, badges, and stats',
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

const heroButton = 'h-14 bg-hero-foreground text-base text-hero hover:bg-hero-foreground/90 focus-visible:ring-hero-foreground/60'
const heroGhost =
  'h-14 text-base hover:bg-hero-foreground/10 hover:text-hero-foreground focus-visible:ring-hero-foreground/60 dark:hover:bg-hero-foreground/10'

const STEP_ICON: Record<RaceStep['key'], LucideIcon> = {
  entry: CreditCard,
  bib: Hash,
  kit: Package,
  distance: Footprints,
}

/** The one thing to do next for this race. */
function mainAction(race: UpcomingRace): { href: string; label: string } {
  const base = `/runner/events/${race.events.id}`
  if (!isConfirmedStatus(race.payment_status)) {
    const isFree = race.race_categories?.price != null && Number(race.race_categories.price) === 0
    return { href: `${base}/payment`, label: isFree ? 'Confirm entry' : 'Pay now' }
  }
  if (isVirtualRace(race)) return { href: `/runner/run-log?event=${race.events.id}`, label: 'Log a run' }
  if (race.bib_number) return { href: `${base}/bib`, label: race.checked_in ? 'Show my bib' : 'Show kit QR' }
  return { href: base, label: 'Race details' }
}

function NextRace({ race, loggedKm }: { race: UpcomingRace; loggedKm: number | null }) {
  const { id, name, event_date, target_distance_km } = race.events
  const days = daysUntil(event_date)
  const date = formatDay(event_date, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })
  const virtual = isVirtualRace(race)
  const target = Number(target_distance_km || 0)
  const action = mainAction(race)
  const details = `/runner/events/${id}`

  return (
    <>
      <div className="flex items-end gap-3">
        <p className={cn(days > 0 ? 'text-[88px]' : 'text-[56px]', 'leading-[0.8] font-bold tracking-[-0.05em] tabular-nums')}>
          {days > 0 ? days : 'Today'}
        </p>
        <h2 id="next-race" className="min-w-0 text-xl leading-tight font-semibold wrap-break-word">
          {days > 0 ? `${days === 1 ? 'day' : 'days'} to ${name}` : name}
        </h2>
      </div>
      {virtual ? (
        <div>
          <p className="text-[15px]">{[race.race_categories?.name, date].filter(Boolean).join(' · ')}</p>
          {target > 0 && loggedKm === null && (
            <p className="mt-3 text-[17px] font-semibold">Could not load your distance. Open this page again.</p>
          )}
          {target > 0 && loggedKm !== null && (
            <>
              <p className="mt-3 text-[28px] leading-tight font-semibold tabular-nums">
                {loggedKm.toFixed(1)} <span className="text-base font-medium">of {target} km</span>
              </p>
              <div
                role="progressbar"
                aria-label="Distance logged"
                aria-valuemin={0}
                aria-valuemax={target}
                aria-valuenow={Math.min(loggedKm, target)}
                aria-valuetext={`${loggedKm.toFixed(1)} of ${target} km`}
                className="mt-2 h-2.5 overflow-hidden rounded-full bg-hero-foreground/20 forced-colors:border"
              >
                <div
                  className="h-full rounded-full bg-hero-foreground forced-colors:bg-[CanvasText]"
                  style={{ width: `${Math.min(100, (loggedKm / target) * 100)}%` }}
                />
              </div>
            </>
          )}
        </div>
      ) : (
        <RaceBib
          eventName={name}
          bib={race.bib_number}
          emptyText={isConfirmedStatus(race.payment_status) ? undefined : 'Your bib number shows here once your entry is confirmed'}
        >
          <p className="mt-2 text-[15px] font-medium">
            {[race.race_categories?.name, date].filter(Boolean).join(' · ')}
          </p>
        </RaceBib>
      )}
      <div className="flex gap-2">
        <Button asChild size="lg" className={cn(heroButton, 'flex-1')}>
          <Link href={action.href}>{action.label}</Link>
        </Button>
        {action.href !== details && (
          <Button asChild size="lg" variant="ghost" className={heroGhost}>
            <Link href={details}>Race details</Link>
          </Button>
        )}
      </div>
    </>
  )
}

function Step({ step }: { step: RaceStep }) {
  const Icon = step.done ? Check : STEP_ICON[step.key]
  const content = (
    <>
      <span
        aria-hidden="true"
        className={cn(
          'flex size-9 shrink-0 items-center justify-center',
          step.done ? 'rounded-full bg-secondary text-secondary-foreground' : 'rounded-xl bg-attention text-attention-foreground',
        )}
      >
        <Icon className="size-[18px]" strokeWidth={2.3} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block font-semibold">{step.title}</span>
        {step.detail && <span className="block text-sm text-muted-foreground">{step.detail}</span>}
      </span>
      {step.done && <span className="text-[13px] text-muted-foreground">Done</span>}
      {step.href && <ChevronRight aria-hidden="true" className="size-[18px] shrink-0 text-muted-foreground" />}
    </>
  )
  const row = 'flex min-h-[60px] items-center gap-3.5 px-4 py-2'
  return (
    <li className="border-b border-border last:border-b-0">
      {step.href ? (
        <Link href={step.href} className={cn(row, 'outline-none transition-colors hover:bg-muted focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset')}>
          {content}
        </Link>
      ) : (
        <div className={row}>{content}</div>
      )}
    </li>
  )
}

export default async function RunnerDashboard() {
  const supabase = await createClient()

  const { data: { user } } = await supabase.auth.getUser()

  const { data: profile } = await supabase
    .from('runner_profiles')
    .select('id, full_name')
    .eq('user_id', user?.id)
    .single()

  const [{ data: runs, error: runsError }, { data: streak }, { data: registrations, error: racesError }, { count: unreadCount }] = await Promise.all([
    supabase
      .from('run_logs')
      .select('distance_km')
      .eq('runner_id', profile?.id),
    supabase
      .from('runner_streaks')
      .select('current_streak, longest_streak')
      .eq('runner_id', profile?.id)
      .maybeSingle(),
    supabase
      .from('registrations')
      .select('id, bib_number, payment_status, checked_in, events(id, name, event_date, status, event_type, target_distance_km), race_categories(name, price)')
      .eq('runner_id', profile?.id),
    supabase
      .from('notifications')
      .select('id', { count: 'exact', head: true })
      .is('read_at', null),
  ])

  const sumKm = (rows: { distance_km: number | null }[]) => rows.reduce((acc, r) => acc + Number(r.distance_km || 0), 0)
  const races = upcomingRaces((registrations ?? []) as unknown as HomeRegistration[])
  const race = races[0]
  // Its own query: the read above stops at 1,000 rows, so adding up this
  // race's runs from it could come out too low.
  let loggedKm: number | null = 0
  if (race && isVirtualRace(race)) {
    const { data, error } = await supabase
      .from('run_logs')
      .select('distance_km')
      .eq('event_id', race.events.id)
      .eq('runner_id', profile?.id)
    loggedKm = error ? null : sumKm(data ?? [])
  }
  const steps = race ? raceSteps(race, loggedKm) : []
  const currentStreak = streak?.current_streak || 0
  const firstName = profile?.full_name?.trim().split(/\s+/)[0]

  return (
    <div className="flex w-full flex-col gap-6 pb-6">
      <HeroCard aria-labelledby="next-race" className="rounded-none rounded-b-3xl px-5 pt-4 pb-6">
        <div className="flex flex-col gap-5">
          <div className="flex min-h-12 items-center justify-between gap-3">
            <h1 className="min-w-0 truncate text-[17px] font-semibold">{firstName ? `Hi, ${firstName}` : 'Hi there'}</h1>
            {user && (
              <NotificationBell
                userId={user.id}
                initialUnread={unreadCount ?? 0}
                className="size-12 shrink-0 bg-hero-foreground text-hero hover:text-hero focus-visible:ring-[3px] focus-visible:ring-hero-foreground/60"
              />
            )}
          </div>
          {race ? (
            <NextRace race={race} loggedKm={loggedKm} />
          ) : (
            <>
              <div>
                <h2 id="next-race" className="text-[28px] leading-tight font-semibold text-balance">
                  {racesError ? 'Could not load your races' : 'No race booked yet'}
                </h2>
                <p className="mt-1 text-[15px]">
                  {racesError
                    ? 'Check your connection and open this page again.'
                    : 'Register for a race and the countdown starts here.'}
                </p>
              </div>
              <Button asChild size="lg" className={heroButton}>
                <Link href="/runner/events">Explore events</Link>
              </Button>
            </>
          )}
        </div>
      </HeroCard>

      {race && (
        <section aria-labelledby="race-steps" className="flex flex-col gap-2.5 px-5">
          <h2 id="race-steps" className="text-lg leading-snug font-semibold text-balance">
            {loggedKm === null ? 'Your race' : stepsHeading(steps, isVirtualRace(race))}
          </h2>
          <Card className="gap-0 overflow-hidden py-1">
            <ul>
              {steps.map((step) => (
                <Step key={step.key} step={step} />
              ))}
            </ul>
          </Card>
        </section>
      )}

      {races.length > 1 && (
        <section aria-labelledby="more-races" className="flex flex-col gap-2.5 px-5">
          <h2 id="more-races" className="text-lg leading-snug font-semibold">Also coming up</h2>
          {/* Linked one by one: Explore leaves out races with closed registration. */}
          <Card className="gap-0 px-1 py-1">
            <ul>
              {races.slice(1).map((other) => (
                <li key={other.id}>
                  <ListRow
                    href={`/runner/events/${other.events.id}`}
                    title={other.events.name}
                    description={[
                      formatDay(other.events.event_date, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }),
                      other.race_categories?.name,
                    ].filter(Boolean).join(' · ')}
                  />
                </li>
              ))}
            </ul>
          </Card>
        </section>
      )}

      <section aria-labelledby="your-running" className="flex flex-col gap-2.5 px-5">
        <h2 id="your-running" className="text-lg leading-snug font-semibold">Your running</h2>
        <div className="grid grid-cols-2 gap-2.5">
          <StatTile label="Total distance" value={runsError ? '–' : sumKm(runs ?? []).toFixed(1)} unit="km" />
          <StatTile
            label="Current streak"
            value={currentStreak}
            unit={currentStreak === 1 ? 'day' : 'days'}
            hint={streak?.longest_streak ? `Best ${plural(streak.longest_streak, 'day')}` : undefined}
          />
        </div>
      </section>

      <nav aria-label="Shortcuts" className="grid grid-cols-2 gap-2.5 px-5">
        <Button asChild variant="secondary" className="h-14 px-3 text-[15px]">
          <Link href="/runner/leaderboard">
            <Trophy aria-hidden="true" className="size-5" />
            Leaderboard
          </Link>
        </Button>
        <Button asChild variant="secondary" className="h-14 px-3 text-[15px]">
          <Link href="/runner/merch">
            <ShoppingBag aria-hidden="true" className="size-5" />
            Merch store
          </Link>
        </Button>
        <Button asChild variant="secondary" className="col-span-2 h-14 px-3 text-[15px]">
          <Link href="/runner/badges">
            <Shield aria-hidden="true" className="size-5" />
            Badges
          </Link>
        </Button>
      </nav>
    </div>
  )
}
