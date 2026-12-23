import { Skeleton } from '@/components/ui/skeleton'

export default function OrganizerEventsLoading() {
  return (
    <div className="mx-auto flex w-full max-w-[1440px] flex-col gap-5 px-4 pt-2 pb-8 sm:px-6">
      <Skeleton className="h-16 w-64 rounded-2xl" />
      <Skeleton className="h-6 w-32 rounded-lg" />
      <Skeleton className="h-64 rounded-3xl" />
      <Skeleton className="h-6 w-24 rounded-lg" />
      <Skeleton className="h-96 rounded-3xl" />
    </div>
  )
}
