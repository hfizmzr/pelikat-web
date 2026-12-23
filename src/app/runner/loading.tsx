import { Skeleton } from '@/components/ui/skeleton'

export default function RunnerLoading() {
  return (
    <div className="flex flex-col gap-6 pb-6">
      <Skeleton className="h-[430px] w-full rounded-none rounded-b-3xl" />
      <div className="flex flex-col gap-2.5 px-5">
        <Skeleton className="h-6 w-60" />
        <Skeleton className="h-[190px] w-full rounded-3xl" />
      </div>
      <div className="flex flex-col gap-2.5 px-5">
        <Skeleton className="h-6 w-32" />
        <div className="grid grid-cols-2 gap-2.5">
          <Skeleton className="h-24 rounded-xl" />
          <Skeleton className="h-24 rounded-xl" />
        </div>
      </div>
    </div>
  )
}
