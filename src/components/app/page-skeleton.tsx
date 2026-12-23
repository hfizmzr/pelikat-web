import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"

/**
 * Shown while a phone page loads. The blocks have the colour of the cards that
 * replace them and only pulse after a moment, so a quick load does not flash.
 */
export function PageSkeleton({ blocks, className }: { blocks: readonly string[]; className?: string }) {
  return (
    <div role="status" className={cn("flex w-full flex-col gap-4 px-5 pt-16 pb-6", className)}>
      <span className="sr-only">Loading</span>
      {blocks.map((block, i) => (
        <Skeleton key={i} aria-hidden="true" className={cn("rounded-3xl bg-card [animation-delay:600ms]", block)} />
      ))}
    </div>
  )
}
