import { cn } from "@/lib/utils"

/** One number with its label. Put several in a grid. */
export function StatTile({
  label,
  value,
  unit,
  hint,
  compact = false,
  className,
}: {
  label: string
  value: React.ReactNode
  unit?: string
  hint?: React.ReactNode
  /** For amounts of money, which are too long for the full size on small screens. */
  compact?: boolean
  className?: string
}) {
  return (
    <div className={cn("rounded-xl bg-card px-[18px] py-4 text-card-foreground", className)}>
      <p className="text-sm text-muted-foreground">{label}</p>
      <p
        className={cn(
          "mt-1 leading-[33px] font-semibold tracking-tight tabular-nums",
          compact ? "text-[22px] xl:text-[30px]" : "text-[30px]",
        )}
      >
        {value}
        {unit && <span className="ml-1.5 text-[15px] font-medium tracking-normal text-muted-foreground">{unit}</span>}
      </p>
      {hint && <p className="mt-1 text-[13px] text-muted-foreground">{hint}</p>}
    </div>
  )
}
