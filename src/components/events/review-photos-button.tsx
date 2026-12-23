'use client'

import type { MouseEvent, ReactNode } from 'react'
import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

/** Jumps to the review queue. When it is open already this only scrolls, every time it is tapped. */
export function ReviewPhotosButton({
  isOpen,
  href,
  className,
  children,
}: {
  isOpen: boolean
  href: string
  className?: string
  children: ReactNode
}) {
  const handleClick = (event: MouseEvent) => {
    if (!isOpen || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    const photos = document.getElementById('photos')
    if (!photos) return
    // A link to the #photos already in the address would reload the page's data and not scroll.
    event.preventDefault()
    photos.scrollIntoView()
  }

  return (
    <Button asChild variant="secondary" className={cn('min-h-11', className)}>
      <Link href={href} prefetch={!isOpen} onClick={handleClick}>
        {children}
      </Link>
    </Button>
  )
}
