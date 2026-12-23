import { ArrowLeft } from "lucide-react"
import Link from "next/link"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

/** The one page title style: title, optional line under it, actions on the right. */
export function PageHeader({
  title,
  description,
  actions,
  back,
  className,
}: {
  title: React.ReactNode
  description?: React.ReactNode
  actions?: React.ReactNode
  /** The page above this one, as an arrow before the title. The label is read out, not shown. */
  back?: { href: string; label: string }
  className?: string
}) {
  const header = (
    <header
      className={cn(
        "flex flex-wrap items-end justify-between gap-x-6 gap-y-4",
        back && "min-w-0 flex-1 pt-1",
        className,
      )}
    >
      <div className="min-w-0">
        <h1 className="text-[28px] leading-tight font-semibold tracking-tight text-balance wrap-break-word text-foreground">
          {title}
        </h1>
        {description && <div className="mt-1 text-[15px] text-muted-foreground">{description}</div>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  )
  if (!back) return header
  return (
    <div className="flex items-start gap-1">
      <Button asChild variant="ghost" size="icon" className="-ml-3 shrink-0">
        <Link href={back.href} aria-label={back.label}>
          <ArrowLeft aria-hidden="true" className="size-5" />
        </Link>
      </Button>
      {header}
    </div>
  )
}
