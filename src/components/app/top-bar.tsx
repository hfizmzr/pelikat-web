import { ArrowLeft } from "lucide-react"
import Link from "next/link"
import { Button } from "@/components/ui/button"

/** The bar on top of a runner sub page: back button, title and an optional action. */
export function TopBar({
  href,
  title,
  description,
  action,
  backLabel = "Back",
  as: Title = "h1",
}: {
  href: string
  title: React.ReactNode
  description?: React.ReactNode
  /** One icon button or link, on the right. */
  action?: React.ReactNode
  backLabel?: string
  /** "p" when the page has its own h1 below. */
  as?: "h1" | "p"
}) {
  return (
    <header className="sticky top-0 z-40 flex min-h-14 items-center gap-1 bg-background/95 px-2 backdrop-blur-md">
      <Button asChild variant="ghost" size="icon">
        <Link href={href} aria-label={backLabel}>
          <ArrowLeft aria-hidden="true" className="size-5" />
        </Link>
      </Button>
      <div className="min-w-0 flex-1 pr-3">
        <Title className="truncate text-lg leading-snug font-semibold text-foreground">{title}</Title>
        {description && <p className="truncate text-[13px] leading-4 text-muted-foreground">{description}</p>}
      </div>
      {action}
    </header>
  )
}
