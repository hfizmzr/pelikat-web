import { Calendar, MapPin } from 'lucide-react'
import { HeroCard } from '@/components/app/hero-card'
import { Progress } from '@/components/ui/progress'
import { StatusTag } from '@/components/ui/status-tag'

/** The bar on top of a phone console tab: title, one line under it, one action. */
export function MobileHeader({
  title,
  description,
  action,
}: {
  title: string
  description?: React.ReactNode
  action?: React.ReactNode
}) {
  return (
    <header className="sticky top-0 z-40 flex min-h-16 items-center justify-between gap-3 bg-background/95 px-4 py-2 backdrop-blur-md">
      <div className="min-w-0">
        <h1 className="text-[22px] leading-7 font-semibold tracking-tight">{title}</h1>
        {description && <p className="truncate text-[13px] leading-5 text-muted-foreground">{description}</p>}
      </div>
      {action && <div className="flex shrink-0 items-center gap-2">{action}</div>}
    </header>
  )
}

/** The race the organizer is working on, with how many runners are checked in. */
export function RaceHero({
  name,
  date,
  location,
  raceDay,
  checkedIn,
  registered,
  checkInRate,
  children,
}: {
  name: string
  date: string
  location: string | null
  raceDay: boolean
  checkedIn: number
  registered: number
  checkInRate: number
  children?: React.ReactNode
}) {
  return (
    <HeroCard aria-labelledby="race-name" className="p-5">
      <div className="flex min-h-6 items-center justify-between gap-3">
        <p className="text-sm font-medium">{raceDay ? 'Race day' : 'Next event'}</p>
        {raceDay && <StatusTag tone="success" className="bg-card">Live</StatusTag>}
      </div>
      <h2 id="race-name" className="mt-1 text-2xl leading-tight font-semibold text-balance wrap-break-word">{name}</h2>
      <p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
        <span className="flex items-center gap-1.5">
          <Calendar aria-hidden="true" className="size-4 shrink-0" />
          {new Date(date).toLocaleDateString('en-MY', { weekday: 'short', day: 'numeric', month: 'short' })}
        </span>
        {location && (
          <span className="flex items-center gap-1.5">
            <MapPin aria-hidden="true" className="size-4 shrink-0" />
            {location}
          </span>
        )}
      </p>
      <Progress
        value={checkInRate}
        aria-label="Checked in"
        className="mt-5 bg-hero-foreground/20 [&>div]:bg-hero-foreground"
      />
      <p className="mt-2 text-sm tabular-nums">
        {checkedIn.toLocaleString()} of {registered.toLocaleString()} checked in · {checkInRate}%
      </p>
      {children}
    </HeroCard>
  )
}
