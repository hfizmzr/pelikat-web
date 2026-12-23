import { Skeleton } from '@/components/ui/skeleton'

export default function RunnerGalleryLoading() {
  return (
    <div className="flex flex-col gap-4 px-5 pt-3 pb-6">
      <Skeleton className="h-8 w-36" />
      <Skeleton className="h-5 w-56" />
      <div className="grid grid-cols-2 gap-2">
        {Array.from({ length: 6 }).map((_, i) => (
          <Skeleton key={i} className="aspect-[4/5] w-full rounded-2xl" />
        ))}
      </div>
    </div>
  )
}
