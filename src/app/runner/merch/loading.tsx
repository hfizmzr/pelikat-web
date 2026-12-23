import { Skeleton } from '@/components/ui/skeleton'

export default function RunnerMerchLoading() {
  return (
    <div className="flex flex-col gap-5 px-5 pt-3 pb-6">
      <Skeleton className="h-9 w-44" />
      <Skeleton className="h-[148px] w-full rounded-2xl" />
      <div className="grid grid-cols-2 gap-3">
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className="h-[300px] rounded-3xl" />
        ))}
      </div>
    </div>
  )
}
