import { CircleCheck, Hash, Ticket, Trophy, type LucideIcon } from 'lucide-react'
import Link from 'next/link'
import { HeroCard } from '@/components/app/hero-card'
import { ListRow } from '@/components/app/list-row'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Progress } from '@/components/ui/progress'
import { StatusTag } from '@/components/ui/status-tag'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { formatDay } from '@/lib/event-dates'
import type { AttentionItem, OverviewCategory, OverviewRace, OverviewRegistration } from '@/lib/organizer-overview'
import { cn } from '@/lib/utils'

const num = (n: number) => n.toLocaleString('en-MY')

function CardHeading({ id, children }: { id: string; children: React.ReactNode }) {
  return <h2 id={id} className="text-lg leading-snug font-semibold">{children}</h2>
}

const onHero = 'focus-visible:ring-hero-foreground/60'

export function NextRaceCard({ race, failed }: { race: OverviewRace | null; failed: boolean }) {
  if (!race) {
    return (
      <HeroCard aria-labelledby="next-race">
        <div className="flex h-full min-h-[252px] flex-col justify-between gap-6">
          <div>
            <h2 id="next-race" className="text-2xl leading-tight font-semibold">
              {failed ? 'Could not load your next race' : 'No upcoming race'}
            </h2>
            <p className="mt-1 text-[15px]">
              {failed ? 'Check your connection and reload the page.' : 'Publish an event and the countdown starts here.'}
            </p>
          </div>
          <Button asChild size="lg" className={cn('self-start bg-hero-foreground text-hero hover:bg-hero-foreground/90', onHero)}>
            <Link href="/organizer/events">Your events</Link>
          </Button>
        </div>
      </HeroCard>
    )
  }

  return (
    <HeroCard aria-labelledby="next-race">
      <div className="flex h-full min-h-[252px] flex-col justify-between gap-6">
        <div>
          <h2 id="next-race" className="text-2xl leading-tight font-semibold text-balance">{race.name}</h2>
          <p className="mt-1 text-[15px]">
            {formatDay(race.eventDate, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}
            {race.isVirtual ? ' · Virtual' : ` · ${race.location || 'Location to be announced'}`}
          </p>
        </div>
        {race.daysToGo > 0 ? (
          <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <span className="text-[96px] leading-[0.85] font-bold tracking-[-0.05em] tabular-nums">{num(race.daysToGo)}</span>
            <span className="text-xl font-semibold">{race.daysToGo === 1 ? 'day to go' : 'days to go'}</span>
          </p>
        ) : (
          <p className="text-[64px] leading-none font-bold tracking-tight">Today</p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button asChild size="lg" className={cn('bg-hero-foreground text-hero hover:bg-hero-foreground/90', onHero)}>
            <Link href={`/organizer/events/${race.id}`}>Open event</Link>
          </Button>
          {/* Virtual events have no kits to hand over. */}
          {!race.isVirtual && (
            <Button
              asChild
              size="lg"
              variant="ghost"
              className={cn('hover:bg-hero-foreground/10 hover:text-hero-foreground dark:hover:bg-hero-foreground/10', onHero)}
            >
              <Link href={`/organizer/events/${race.id}/checkin`}>Check-in</Link>
            </Button>
          )}
        </div>
      </div>
    </HeroCard>
  )
}

const MAX_CATEGORIES = 4
const ALMOST_FULL = 0.9

export function PlacesFilledCard({ raceId, categories }: { raceId: string; categories: OverviewCategory[] | null }) {
  const fill = (c: OverviewCategory) => (c.maxSlots ? c.filled / c.maxSlots : 0)
  // Fullest first, so the ones about to sell out are never the ones left out.
  const sorted = [...(categories ?? [])].sort((a, b) => fill(b) - fill(a) || a.name.localeCompare(b.name))
  const filled = sorted.reduce((sum, c) => sum + c.filled, 0)
  const limited = sorted.length > 0 && sorted.every((c) => c.maxSlots)
  const places = sorted.reduce((sum, c) => sum + (c.maxSlots ?? 0), 0)

  return (
    <Card role="region" aria-labelledby="places-filled" className="gap-4 px-6">
      <div>
        <CardHeading id="places-filled">Places filled</CardHeading>
        {categories && sorted.length > 0 && (
          <p className="flex flex-wrap items-baseline gap-x-2">
            <span className="text-[45px] leading-tight font-semibold tracking-tight tabular-nums">{num(filled)}</span>
            <span className="text-muted-foreground">{limited ? `of ${num(places)} places` : 'registered'}</span>
          </p>
        )}
      </div>

      {!categories ? (
        <p className="text-muted-foreground">Could not load the numbers. Reload the page to try again.</p>
      ) : sorted.length === 0 ? (
        <>
          <p className="text-muted-foreground">This event has no categories yet, so nobody can register.</p>
          <Button asChild variant="secondary" className="self-start">
            <Link href={`/organizer/events/${raceId}/categories`}>Add categories</Link>
          </Button>
        </>
      ) : (
        <ul className="flex flex-col gap-4">
          {sorted.slice(0, MAX_CATEGORIES).map((c) => {
            const left = c.maxSlots ? Math.max(c.maxSlots - c.filled, 0) : null
            const tight = left !== null && fill(c) >= ALMOST_FULL
            return (
              <li key={c.id}>
                <div className="flex justify-between gap-3">
                  <span className="min-w-0 truncate font-medium">{c.name}</span>
                  <span className={cn('shrink-0 tabular-nums', tight ? 'font-semibold text-warning' : 'text-muted-foreground')}>
                    {left === null ? `${num(c.filled)}, no limit` : left === 0 ? 'Full' : tight ? `${num(left)} left` : `${num(c.filled)} / ${num(c.maxSlots!)}`}
                  </span>
                </div>
                {left !== null && (
                  <Progress
                    value={Math.min(fill(c) * 100, 100)}
                    aria-label={`${c.name}: ${num(c.filled)} of ${num(c.maxSlots!)} places filled`}
                    className={cn('mt-2', tight && '[&_[data-slot=progress-indicator]]:bg-warning')}
                  />
                )}
              </li>
            )
          })}
        </ul>
      )}
      {sorted.length > MAX_CATEGORIES && (
        <Button asChild variant="link" className="h-auto self-start p-0 has-[>svg]:px-0">
          <Link href={`/organizer/events/${raceId}/categories`}>All {sorted.length} categories</Link>
        </Button>
      )}
    </Card>
  )
}

const ATTENTION_ICON: Record<AttentionItem['kind'], LucideIcon> = { payment: Ticket, bib: Hash, results: Trophy }

export function AttentionCard({ items, className }: { items: AttentionItem[] | null; className?: string }) {
  return (
    <Card role="region" aria-labelledby="attention" className={cn('gap-2 px-3 pb-3', className)}>
      <div className="px-3">
        <CardHeading id="attention">Needs your attention</CardHeading>
      </div>
      {items === null ? (
        <p className="px-3 pb-3 text-muted-foreground">Could not check right now. Reload the page to try again.</p>
      ) : items.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 px-3 py-8 text-center">
          <CircleCheck className="size-8 text-success" strokeWidth={1.75} aria-hidden="true" />
          <p className="font-medium">You&apos;re all caught up</p>
        </div>
      ) : (
        <ul className="flex flex-col gap-1">
          {items.map((item) => (
            <li key={item.kind}>
              <ListRow
                icon={ATTENTION_ICON[item.kind]}
                tone={item.kind === 'payment' ? 'attention' : 'default'}
                title={item.title}
                description={item.description}
                href={item.href}
              />
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}

const BAR_AREA = 112

export function RegistrationsPerDayCard({ days }: { days: { date: string; count: number }[] | null }) {
  const total = days?.reduce((sum, d) => sum + d.count, 0) ?? 0
  const peak = days?.reduce((best, d) => (d.count > best.count ? d : best), days[0])

  if (!days || !peak || total === 0) {
    return (
      <Card role="region" aria-labelledby="per-day" className="gap-1 px-6">
        <CardHeading id="per-day">{days ? 'No registrations in the last 14 days' : 'Registrations per day'}</CardHeading>
        <p className="text-muted-foreground">
          {days ? 'New entries show up here, day by day.' : 'Could not load the numbers. Reload the page to try again.'}
        </p>
      </Card>
    )
  }

  const first = formatDay(days[0].date)
  const last = formatDay(days[days.length - 1].date)
  return (
    <Card role="region" aria-labelledby="per-day" className="gap-4 px-6">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <CardHeading id="per-day">
          {num(total)} {total === 1 ? 'registration' : 'registrations'} in the last {days.length} days
        </CardHeading>
        <p className="text-[13px] text-muted-foreground">Busiest day: {formatDay(peak.date)}</p>
      </div>
      <div
        role="img"
        aria-label={`Registrations per day, ${first} to ${last}. Highest on ${formatDay(peak.date)} with ${num(peak.count)}.`}
        className="grid grid-cols-14 items-end gap-1 text-center text-[11px] tabular-nums sm:gap-2 sm:text-[13px]"
      >
        {days.map((d) => (
          <div key={d.date} className="flex min-w-0 flex-col gap-1.5" title={`${formatDay(d.date)}: ${num(d.count)}`}>
            <span className={cn(d.count === 0 && 'text-muted-foreground', d.date === peak.date && 'font-semibold')}>{num(d.count)}</span>
            <span
              className={cn(
                'rounded-lg forced-colors:border',
                d.count === 0 ? 'bg-accent' : d.date === peak.date ? 'bg-primary' : 'bg-chart-5',
              )}
              style={{ height: d.count === 0 ? 4 : Math.max(Math.round((d.count / peak.count) * BAR_AREA), 10) }}
            />
            <span className="text-muted-foreground">{Number(d.date.slice(-2))}</span>
          </div>
        ))}
      </div>
    </Card>
  )
}

export function RecentRegistrationsCard({ rows }: { rows: OverviewRegistration[] | null }) {
  return (
    <Card role="region" aria-labelledby="recent" className="@container gap-2 pt-5 pb-2">
      <div className="flex items-center justify-between gap-3 px-6">
        <CardHeading id="recent">Recent registrations</CardHeading>
        <Button asChild variant="link" className="px-0">
          <Link href="/organizer/runners">All runners</Link>
        </Button>
      </div>
      {!rows ? (
        <p className="px-6 pb-4 text-muted-foreground">Could not load the latest entries. Reload the page to try again.</p>
      ) : rows.length === 0 ? (
        <div className="px-6 py-10 text-center">
          <p className="font-medium">No registrations yet</p>
          <p className="mt-1 text-[14px] text-muted-foreground">Publish an event to start taking entries</p>
        </div>
      ) : (
        // Columns that do not fit fold into the runner cell instead of scrolling sideways.
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="pl-6">Runner</TableHead>
              <TableHead className="hidden @2xl:table-cell">Event and category</TableHead>
              <TableHead className="hidden @3xl:table-cell">Bib</TableHead>
              <TableHead className="hidden @3xl:table-cell">Registered</TableHead>
              <TableHead className="pr-6">Payment</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.id}>
                <TableCell className="pl-6 whitespace-normal">
                  <div className="flex items-center gap-3">
                    <span
                      aria-hidden="true"
                      className="flex size-8 shrink-0 items-center justify-center rounded-full bg-secondary font-semibold text-secondary-foreground"
                    >
                      {(r.runnerName || 'U').charAt(0).toUpperCase()}
                    </span>
                    <div className="min-w-0">
                      <p className="font-medium">{r.runnerName || 'Unknown runner'}</p>
                      <p className="text-[13px] text-muted-foreground @2xl:hidden">
                        {[r.eventName, r.categoryName].filter(Boolean).join(' · ') || '—'}
                      </p>
                    </div>
                  </div>
                </TableCell>
                <TableCell className="hidden whitespace-normal @2xl:table-cell">
                  <p>{r.eventName || '—'}</p>
                  {r.categoryName && <p className="text-[13px] text-muted-foreground">{r.categoryName}</p>}
                </TableCell>
                <TableCell className={cn('hidden tabular-nums @3xl:table-cell', r.bib ? 'font-medium' : 'text-muted-foreground')}>
                  {r.bib || (r.isVirtual ? 'Virtual' : 'Not assigned')}
                </TableCell>
                <TableCell className="hidden text-muted-foreground @3xl:table-cell">{r.registeredOn}</TableCell>
                <TableCell className="pr-6">
                  <StatusTag status={r.paymentStatus} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </Card>
  )
}
