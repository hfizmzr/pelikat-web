import { PageSkeleton } from '@/components/app/page-skeleton'

export default function RunLogLoading() {
  return <PageSkeleton blocks={['h-60 bg-hero', 'h-72', 'h-48']} />
}
