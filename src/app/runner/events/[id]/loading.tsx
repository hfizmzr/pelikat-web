import { Skeleton } from '@/components/ui/skeleton'

export default function RunnerEventDetailLoading() {
  return (
    <div className="flex flex-col gap-6 px-5 pt-3 pb-6">
      <Skeleton className="h-8 w-40" />
      <Skeleton className="h-[200px] w-full rounded-3xl" />
      <Skeleton className="h-[260px] w-full rounded-3xl" />
      <Skeleton className="h-[150px] w-full rounded-3xl" />
    </div>
  )
}
