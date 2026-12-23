'use client'

import { useTransition, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { buildPhotoManagerHref, type PhotoTab } from '@/components/events/photo-manager-shared'

export type { PhotoTab }

const TABS: { value: PhotoTab; label: string }[] = [
  { value: 'review', label: 'Review queue' },
  { value: 'gallery', label: 'Photo gallery' },
  { value: 'rejected', label: 'Rejected' },
]

interface PhotoManagerTabsProps {
  eventId: string
  activeTab: PhotoTab
  reviewPage: number
  galleryPage: number
  rejectedPage: number
  batchId: string | null
  reviewCount: number
  galleryCount: number
  rejectedCount: number
  children: ReactNode
}

export function PhotoManagerTabs({
  eventId,
  activeTab,
  reviewPage,
  galleryPage,
  rejectedPage,
  batchId,
  reviewCount,
  galleryCount,
  rejectedCount,
  children,
}: PhotoManagerTabsProps) {
  const router = useRouter()
  const [isPending, startTransition] = useTransition()

  const counts: Record<PhotoTab, number> = { review: reviewCount, gallery: galleryCount, rejected: rejectedCount }

  const handleTabChange = (nextValue: string) => {
    if (nextValue !== 'review' && nextValue !== 'gallery' && nextValue !== 'rejected') {
      return
    }
    if (nextValue === activeTab) return

    const href = buildPhotoManagerHref(
      eventId,
      nextValue,
      reviewPage,
      galleryPage,
      rejectedPage,
      batchId
    )
    startTransition(() => {
      router.push(href, { scroll: false })
    })
  }

  return (
    <Tabs value={activeTab} onValueChange={handleTabChange} className="space-y-4">
      <TabsList>
        {TABS.map(({ value, label }) => (
          <TabsTrigger key={value} value={value} className="max-sm:gap-1 max-sm:px-2.5">
            {label}
            <span className="tabular-nums opacity-80">{counts[value].toLocaleString()}</span>
          </TabsTrigger>
        ))}
      </TabsList>
      <div className={isPending ? 'opacity-60 transition-opacity' : undefined}>
        {children}
      </div>
    </Tabs>
  )
}
