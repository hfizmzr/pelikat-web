import { Skeleton } from '@/components/ui/skeleton'

export default function OrganizerLoading() {
  return (
    <div className="mx-auto flex w-full max-w-[1440px] flex-col gap-5 px-4 pt-2 pb-8 sm:px-6">
      <Skeleton className="h-12 w-48 rounded-full" />
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(320px,100%),1fr))] gap-5">
        {Array.from({ length: 3 }).map((_, i) => (
          <Skeleton key={i} className="h-[300px] rounded-3xl" />
        ))}
      </div>
      <Skeleton className="h-60 rounded-3xl" />
      <Skeleton className="h-80 rounded-3xl" />
    </div>
  )
}
