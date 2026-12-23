/**
 * FR-54: race-day schedule card fed from the migration-092 event columns
 * (start_time / flag_off_time / cutoff_time, all nullable). Server pages
 * thread the three columns straight through; NULL renders "To be announced"
 * per row, and an event with no times at all renders a single TBA line.
 */

interface RaceDayScheduleCardProps {
  startTime: string | null
  flagOffTime: string | null
  cutoffTime: string | null
}

/** DB `time` arrives as 'HH:MM[:SS]' — rendered as 12h 'h:MM AM/PM'. */
function formatTime(time: string): string {
  const [hStr, mStr] = time.split(':')
  const h = Number(hStr)
  const suffix = h >= 12 ? 'PM' : 'AM'
  const hour12 = h % 12 === 0 ? 12 : h % 12
  return `${hour12}:${mStr} ${suffix}`
}

export function RaceDayScheduleCard({ startTime, flagOffTime, cutoffTime }: RaceDayScheduleCardProps) {
  const rows = [
    { label: 'Event start', value: startTime },
    { label: 'Flag-off', value: flagOffTime },
    { label: 'Cut-off', value: cutoffTime },
  ]

  return (
    <section className="rounded-3xl bg-card p-5 text-card-foreground">
      <h2 className="mb-3 text-lg leading-snug font-semibold">Race-day schedule</h2>
      {rows.every((row) => !row.value) ? (
        <p className="text-[15px] text-muted-foreground">Schedule to be announced</p>
      ) : (
        <dl className="flex flex-col gap-2.5 text-[15px]">
          {rows.map((row) => (
            <div key={row.label} className="flex items-center justify-between gap-3">
              <dt className="text-muted-foreground">{row.label}</dt>
              <dd className="font-semibold tabular-nums">{row.value ? formatTime(row.value) : 'To be announced'}</dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  )
}
