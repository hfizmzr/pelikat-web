/** Font size that keeps the bib number on one line inside its container.
 * Geist Mono glyphs advance 0.6em; 0.62 leaves a little air. Short bibs stay
 * at the full 58px, long ones shrink with the card width (cqi). */
function bibFontSize(bib: string): string {
  const chars = Math.max(bib.length, 4)
  return `min(58px, ${(100 / (chars * 0.62)).toFixed(2)}cqi)`
}

const HOLES = ['left-2.5 top-2.5', 'right-2.5 top-2.5', 'bottom-2.5 left-2.5', 'bottom-2.5 right-2.5']

/**
 * The race bib: Tyvek white with dark ink in both themes, like the printed
 * one. The band takes --primary, so on event-themed pages it carries the
 * event's own colour.
 */
export function RaceBib({
  eventName,
  bandNote,
  label,
  bib,
  emptyText = 'Bib number not assigned yet',
  children,
}: {
  eventName: string
  bandNote?: string
  /** Small heading above the number, in the event's own words. */
  label?: string
  bib: string | null | undefined
  emptyText?: string
  children?: React.ReactNode
}) {
  return (
    <div className="relative w-full overflow-hidden rounded-xl bg-[oklch(0.985_0.004_90)] text-center text-[oklch(0.2_0.01_240)]">
      <div className="bg-primary px-8 py-2.5 text-primary-foreground">
        <p className="truncate text-sm font-semibold">{eventName}</p>
        {bandNote && <p className="text-[13px]">{bandNote}</p>}
      </div>
      {HOLES.map((position) => (
        <span
          key={position}
          aria-hidden="true"
          className={`absolute size-2 rounded-full bg-[oklch(0.2_0.01_240/0.2)] ${position}`}
        />
      ))}
      <div className="px-6 pt-4 pb-5">
        {label && <h2 className="text-[13px] text-[oklch(0.2_0.01_240/0.7)]">{label}</h2>}
        {bib ? (
          // One line, always: the number is sized to the card's width.
          <div className="mt-1 w-full" style={{ containerType: 'inline-size' }}>
            <p
              className="font-mono leading-none font-bold tracking-tight whitespace-nowrap tabular-nums"
              style={{ fontSize: bibFontSize(bib) }}
            >
              {bib}
            </p>
          </div>
        ) : (
          <p className="mx-auto max-w-[24ch] py-2 text-[17px] leading-snug font-medium text-[oklch(0.2_0.01_240/0.7)]">
            {emptyText}
          </p>
        )}
        {children}
      </div>
    </div>
  )
}
