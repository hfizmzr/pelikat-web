import { PageSkeleton } from '@/components/app/page-skeleton'

// Without this file a tap in the bottom menu shows nothing until the whole next page has arrived.
export default function OrganizerMobileLoading() {
  return <PageSkeleton className="px-4 pt-[72px]" blocks={['h-56', 'h-28', 'h-60']} />
}
