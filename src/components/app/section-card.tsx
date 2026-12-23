import { useId } from "react"
import { cn } from "@/lib/utils"

/** A card with its own heading, for forms and settings on phone pages. */
export function SectionCard({
  title,
  description,
  danger = false,
  children,
}: {
  title: string
  description?: React.ReactNode
  /** For actions that delete something. */
  danger?: boolean
  children: React.ReactNode
}) {
  const id = useId()
  return (
    <section aria-labelledby={id} className="flex flex-col gap-4 rounded-3xl bg-card p-5 text-card-foreground">
      <div>
        <h2 id={id} className={cn("text-lg leading-snug font-semibold", danger && "text-destructive")}>{title}</h2>
        {description && <p className="mt-0.5 text-sm text-pretty text-muted-foreground">{description}</p>}
      </div>
      {children}
    </section>
  )
}
