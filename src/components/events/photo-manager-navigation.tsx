'use client'

import { createContext, useContext, useOptimistic, useTransition, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import type { PhotoTab } from '@/components/events/photo-manager-shared'
import type { PhotoManagerPosition } from '@/lib/photo-manager'

type ShownPosition = PhotoManagerPosition & { tab: PhotoTab }

type PhotoManagerNavigationValue = {
  /** What the server last sent. */
  activeTab: PhotoTab
  position: PhotoManagerPosition
  /** What the organizer picked, before its photos arrive. */
  shown: ShownPosition
  isPending: boolean
  navigate: (next: Partial<ShownPosition>, href: string) => void
}

const NavigationContext = createContext<PhotoManagerNavigationValue | null>(null)

/**
 * Shared by the tabs and the batch filter, so each knows what was just picked in
 * the other: a tab tapped while a batch still loads keeps that batch.
 */
export function PhotoManagerNavigation({
  activeTab,
  position,
  children,
}: {
  activeTab: PhotoTab
  position: PhotoManagerPosition
  children: ReactNode
}) {
  const router = useRouter()
  const [isPending, startTransition] = useTransition()
  const [shown, setShown] = useOptimistic<ShownPosition>({ ...position, tab: activeTab })

  const navigate = (next: Partial<ShownPosition>, href: string) => {
    startTransition(() => {
      setShown({ ...shown, ...next })
      // Stay at the photos instead of jumping to the top of the page.
      router.push(href, { scroll: false })
    })
  }

  return (
    <NavigationContext.Provider value={{ activeTab, position, shown, isPending, navigate }}>
      {children}
    </NavigationContext.Provider>
  )
}

export function usePhotoManagerNavigation() {
  const value = useContext(NavigationContext)
  if (!value) throw new Error('usePhotoManagerNavigation needs a PhotoManagerNavigation around it')
  return value
}
