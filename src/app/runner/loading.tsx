import { PageSkeleton } from '@/components/app/page-skeleton'

export default function RunnerLoading() {
  return <PageSkeleton className="pt-0" blocks={['-mx-5 h-[430px] rounded-t-none bg-hero', 'h-[190px]', 'h-24']} />
}
