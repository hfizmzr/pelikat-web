import { cn } from "@/lib/utils"

const LANES = [70, 102, 134, 166, 198, 230]

/** Running-track lanes, drawn in the card's own text colour. */
function TrackLanes() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 420 320"
      preserveAspectRatio="xMaxYMid slice"
      fill="none"
      stroke="currentColor"
      strokeWidth="20"
      className="pointer-events-none absolute inset-0 size-full opacity-[0.08]"
    >
      {LANES.map((r) => (
        <path key={r} d={`M420 ${270 - r} H330 A${r} ${r} 0 0 0 330 ${270 + r} H420`} />
      ))}
    </svg>
  )
}

/**
 * The one big coloured card on a screen. Use tone="event" on pages that can
 * carry an event theme, so the card follows the event's own colour.
 */
export function HeroCard({
  tone = "platform",
  className,
  children,
  ...props
}: React.ComponentProps<"section"> & { tone?: "platform" | "event" }) {
  return (
    <section
      className={cn(
        "relative isolate overflow-hidden rounded-3xl p-6",
        tone === "event" ? "bg-primary text-primary-foreground" : "bg-hero text-hero-foreground",
        className,
      )}
      {...props}
    >
      <TrackLanes />
      <div className="relative h-full">{children}</div>
    </section>
  )
}
