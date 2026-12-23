import { Skeleton } from '@/components/ui/skeleton'

export default function RunnerEventsLoading() {
  return (
    <div className="flex flex-col px-5 pt-5 pb-6">
      <Skeleton className="h-9 w-52" />
      <Skeleton className="mt-3 h-12 w-full rounded-full" />
      <Skeleton className="mt-3 h-[52px] w-full rounded-full" />
      <Skeleton className="mt-6 h-6 w-40" />
      <Skeleton className="mt-2.5 h-[380px] w-full rounded-3xl" />
    </div>
  )
}
