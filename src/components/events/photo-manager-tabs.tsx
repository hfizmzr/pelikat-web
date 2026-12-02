'use client'

import { useTransition, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { Badge } from '@/components/ui/badge'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { buildPhotoManagerHref, type PhotoTab } from '@/components/events/photo-manager-shared'

export type { PhotoTab }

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
      <div className="flex flex-wrap items-center justify-between gap-3">
        <TabsList>
          <TabsTrigger value="review">
            Review queue
            <Badge variant={activeTab === 'review' ? 'secondary' : 'outline'} className="ml-1">
              {reviewCount}
            </Badge>
          </TabsTrigger>
          <TabsTrigger value="gallery">
            Photo gallery
            <Badge variant={activeTab === 'gallery' ? 'secondary' : 'outline'} className="ml-1">
              {galleryCount}
            </Badge>
          </TabsTrigger>
          <TabsTrigger value="rejected">
            Rejected
            <Badge variant={activeTab === 'rejected' ? 'secondary' : 'outline'} className="ml-1">
              {rejectedCount}
            </Badge>
          </TabsTrigger>
        </TabsList>
      </div>
      <div className={isPending ? 'opacity-60 transition-opacity' : undefined}>
        {children}
      </div>
    </Tabs>
  )
}
