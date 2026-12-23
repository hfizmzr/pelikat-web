import { PageSkeleton } from '@/components/app/page-skeleton'

export default function ProfileLoading() {
  return <PageSkeleton blocks={['h-80', 'h-80', 'h-60']} />
}
