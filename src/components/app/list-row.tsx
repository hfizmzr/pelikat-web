import { ChevronRight, type LucideIcon } from "lucide-react"
import Link from "next/link"
import { cn } from "@/lib/utils"

/** A row in a card: icon, title, supporting line. With href the whole row is one link. */
export function ListRow({
  icon: Icon,
  tone = "default",
  title,
  description,
  trailing,
  href,
  className,
}: {
  icon?: LucideIcon
  /** "attention" marks something waiting on the reader. */
  tone?: "default" | "attention"
  title: React.ReactNode
  description?: React.ReactNode
  /** Keep this to text or a tag when href is set: links can't hold buttons. */
  trailing?: React.ReactNode
  href?: string
  className?: string
}) {
  const content = (
    <>
      {Icon && (
        <span
          aria-hidden="true"
          className={cn(
            "flex size-11 shrink-0 items-center justify-center rounded-[14px]",
            tone === "attention" ? "bg-attention text-attention-foreground" : "bg-secondary text-secondary-foreground",
          )}
        >
          <Icon className="size-5" />
        </span>
      )}
      <span className="min-w-0 flex-1">
        <span className="block font-semibold">{title}</span>
        {description && <span className="block text-[13px] text-muted-foreground">{description}</span>}
      </span>
      {trailing}
      {href && <ChevronRight aria-hidden="true" className="size-[18px] shrink-0 text-muted-foreground" />}
    </>
  )
  const classes = cn("flex min-h-[60px] items-center gap-3.5 rounded-2xl px-3 py-1.5", className)
  if (!href) return <div className={classes}>{content}</div>
  return (
    <Link
      href={href}
      className={cn(classes, "outline-none transition-colors hover:bg-muted focus-visible:ring-[3px] focus-visible:ring-ring/50")}
    >
      {content}
    </Link>
  )
}
