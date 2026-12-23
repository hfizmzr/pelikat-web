import { Skeleton } from '@/components/ui/skeleton'

// Without this file a tap in the bottom menu shows nothing until the whole next page has arrived.
export default function OrganizerMobileLoading() {
  return (
    <div className="flex w-full flex-col" role="status" aria-label="Loading">
      <div className="flex min-h-16 items-center px-4 py-2">
        <Skeleton className="h-7 w-36 rounded-lg" />
      </div>
      <div className="flex flex-col gap-6 px-4 pt-2 pb-8">
        <Skeleton className="h-56 rounded-3xl" />
        <div className="grid grid-cols-2 gap-3">
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="h-28 rounded-xl" />
          ))}
        </div>
        <Skeleton className="h-60 rounded-3xl" />
      </div>
    </div>
  )
}
