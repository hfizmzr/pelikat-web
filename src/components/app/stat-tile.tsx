import { cn } from "@/lib/utils"

/** One number with its label. Put several in a grid. */
export function StatTile({
  label,
  value,
  unit,
  hint,
  className,
}: {
  label: string
  value: React.ReactNode
  unit?: string
  hint?: React.ReactNode
  className?: string
}) {
  return (
    <div className={cn("rounded-xl bg-card px-[18px] py-4 text-card-foreground", className)}>
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className="mt-1 text-[30px] leading-[1.1] font-semibold tracking-tight tabular-nums">
        {value}
        {unit && <span className="ml-1.5 text-[15px] font-medium tracking-normal text-muted-foreground">{unit}</span>}
      </p>
      {hint && <p className="mt-1 text-[13px] text-muted-foreground">{hint}</p>}
    </div>
  )
}
