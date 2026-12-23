import type { LucideIcon } from "lucide-react"
import { cn } from "@/lib/utils"

const TONES = {
  info: "bg-secondary text-secondary-foreground",
  warn: "bg-attention text-attention-foreground",
  error: "bg-destructive/10 text-destructive",
  success: "bg-success/12 text-success",
}

/** A message on a tint. Give it a role when it appears after the page has loaded. */
export function Notice({
  tone,
  icon: Icon,
  role,
  children,
}: {
  tone: keyof typeof TONES
  icon: LucideIcon
  role?: "alert" | "status"
  children: React.ReactNode
}) {
  return (
    <div role={role} className={cn("flex items-start gap-3 rounded-2xl p-4 text-sm", TONES[tone])}>
      <Icon aria-hidden="true" className="mt-px size-[18px] shrink-0" />
      <div className="min-w-0 flex-1 wrap-break-word">{children}</div>
    </div>
  )
}
