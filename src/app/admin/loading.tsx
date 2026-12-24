import { Skeleton } from '@/components/ui/skeleton'

// Card-coloured blocks that only pulse after a moment, so a quick load does not flash.
const block = 'rounded-3xl bg-card [animation-delay:600ms]'

export default function AdminLoading() {
  return (
    <div role="status" className="flex flex-col gap-5">
      <span className="sr-only">Loading</span>
      <Skeleton className="h-12 w-48 rounded-full bg-card [animation-delay:600ms]" />
      <div className="grid gap-3 md:grid-cols-3">
        {Array.from({ length: 3 }).map((_, i) => (
          <Skeleton key={i} className={`h-28 ${block}`} />
        ))}
      </div>
      <Skeleton className={`h-80 ${block}`} />
      <Skeleton className={`h-60 ${block}`} />
    </div>
  )
}
