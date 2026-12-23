import type { ReactNode } from 'react'
import Link from 'next/link'
import type { LucideIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { buildPhotoManagerHref, type PhotoTab } from '@/components/events/photo-manager-shared'
import type { PhotoManagerPosition } from '@/lib/photo-manager'

/** Link to one page of a tab, at its first photo. The other tabs keep the page they are on. */
export function photoPageHref(position: PhotoManagerPosition, tab: PhotoTab, page: number) {
  const href = buildPhotoManagerHref(
    position.eventId,
    tab,
    tab === 'review' ? page : position.reviewPage,
    tab === 'gallery' ? page : position.galleryPage,
    tab === 'rejected' ? page : position.rejectedPage,
    position.batchId
  )
  return `${href}#photos`
}

function PageLink({ href, children }: { href: string | null; children: ReactNode }) {
  if (!href) {
    return (
      <Button variant="outline" size="sm" disabled>
        {children}
      </Button>
    )
  }
  return (
    <Button asChild variant="outline" size="sm">
      <Link href={href}>{children}</Link>
    </Button>
  )
}

/** Previous and next under a tab's photos. Nothing to show when they fit on one page. */
export function PhotoPagination({
  position,
  tab,
  page,
  total,
  pageSize,
}: {
  position: PhotoManagerPosition
  tab: PhotoTab
  page: number
  total: number
  pageSize: number
}) {
  if (total <= pageSize) return null
  const first = (page - 1) * pageSize + 1
  const last = Math.min(page * pageSize, total)

  return (
    <nav aria-label="Photo pages" className="flex flex-wrap items-center justify-between gap-3">
      <p className="text-sm text-muted-foreground tabular-nums">
        Showing {first.toLocaleString()} to {last.toLocaleString()} of {total.toLocaleString()}
      </p>
      <div className="flex gap-2">
        <PageLink href={page > 1 ? photoPageHref(position, tab, page - 1) : null}>Previous</PageLink>
        <PageLink href={last < total ? photoPageHref(position, tab, page + 1) : null}>Next</PageLink>
      </div>
    </nav>
  )
}

export function PhotoTabEmpty({ icon: Icon, title, children }: { icon: LucideIcon; title: string; children: ReactNode }) {
  return (
    <div className="flex flex-col items-center rounded-3xl bg-card px-6 py-12 text-center">
      <span className="mb-4 flex size-14 items-center justify-center rounded-2xl bg-secondary text-secondary-foreground">
        <Icon aria-hidden="true" className="size-6" />
      </span>
      <p className="font-semibold">{title}</p>
      <p className="mt-1 max-w-sm text-sm text-pretty text-muted-foreground">{children}</p>
    </div>
  )
}

/** Same column rule for every tab with cards, so they fit beside the upload column too. */
export const PHOTO_CARD_GRID = 'grid grid-cols-[repeat(auto-fill,minmax(min(100%,270px),1fr))] gap-3'
