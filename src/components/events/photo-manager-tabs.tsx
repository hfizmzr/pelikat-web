'use client'

import { useEffect, useRef, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import type { PrefetchKind } from 'next/dist/client/components/router-reducer/router-reducer-types'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { usePhotoManagerNavigation } from '@/components/events/photo-manager-navigation'
import { buildPhotoManagerHref, type PhotoTab } from '@/components/events/photo-manager-shared'

export type { PhotoTab }

const TABS: { value: PhotoTab; label: string }[] = [
  { value: 'review', label: 'Review queue' },
  { value: 'gallery', label: 'Photo gallery' },
  { value: 'rejected', label: 'Rejected' },
]

/** Photos loaded ahead this recently are shown as they are. */
const FRESH_MS = 10_000

interface PhotoManagerTabsProps {
  reviewCount: number
  galleryCount: number
  rejectedCount: number
  children: ReactNode
}

function PhotosLoading() {
  return (
    <div role="status" aria-label="Loading photos" className="grid grid-cols-2 gap-3 md:grid-cols-3">
      {Array.from({ length: 6 }, (_, i) => (
        <Skeleton key={i} className="h-56 rounded-3xl" />
      ))}
    </div>
  )
}

/**
 * The page sends only the open tab's photos, so it stays quick to open. The
 * other tabs load in the background right after, which makes switching instant.
 */
export function PhotoManagerTabs({
  reviewCount,
  galleryCount,
  rejectedCount,
  children,
}: PhotoManagerTabsProps) {
  const router = useRouter()
  const { activeTab, position, shown, navigate } = usePhotoManagerNavigation()
  const { eventId, reviewPage, galleryPage, rejectedPage, batchId } = position
  const shownTab = shown.tab

  const counts: Record<PhotoTab, number> = { review: reviewCount, gallery: galleryCount, rejected: rejectedCount }

  // Nothing loaded ahead is older than this moment.
  const loadedAt = useRef(0)
  const refreshNextTab = useRef(false)
  useEffect(() => {
    loadedAt.current = Date.now()
  }, [])

  useEffect(() => {
    let current = true
    const loadAhead = (tab: PhotoTab) => {
      router.prefetch(buildPhotoManagerHref(eventId, tab, reviewPage, galleryPage, rejectedPage, batchId), {
        // The default loads only the page outline, not its photos.
        kind: 'full' as PrefetchKind,
        // Confirming, rejecting and new batches empty the cache: load it again.
        onInvalidate: () => {
          if (!current) return
          loadedAt.current = Date.now()
          loadAhead(tab)
        },
      })
    }
    for (const { value } of TABS) if (value !== activeTab) loadAhead(value)
    return () => {
      current = false
    }
  }, [router, eventId, activeTab, reviewPage, galleryPage, rejectedPage, batchId])

  // The photos loaded ahead show at once. If they are not fresh, get newer ones right after:
  // a batch may still be tagging, or a colleague may be confirming bibs too.
  useEffect(() => {
    if (!refreshNextTab.current) return
    refreshNextTab.current = false
    loadedAt.current = Date.now()
    router.refresh()
  }, [router, activeTab])

  const handleTabChange = (nextValue: string) => {
    const next = TABS.find((tab) => tab.value === nextValue)?.value
    if (!next || next === shownTab) return

    refreshNextTab.current = Date.now() - loadedAt.current > FRESH_MS
    navigate(
      { tab: next },
      buildPhotoManagerHref(eventId, next, shown.reviewPage, shown.galleryPage, shown.rejectedPage, shown.batchId)
    )
  }

  return (
    <Tabs value={shownTab} onValueChange={handleTabChange} className="space-y-4">
      <TabsList>
        {TABS.map(({ value, label }) => (
          <TabsTrigger key={value} value={value} className="max-sm:gap-1 max-sm:px-2.5">
            {label}
            <span className="tabular-nums opacity-80">{counts[value].toLocaleString()}</span>
          </TabsTrigger>
        ))}
      </TabsList>
      {shownTab === activeTab ? (
        children
      ) : (
        <TabsContent value={shownTab}>
          <PhotosLoading />
        </TabsContent>
      )}
    </Tabs>
  )
}
