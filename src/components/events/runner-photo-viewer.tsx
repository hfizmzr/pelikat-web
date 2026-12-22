'use client'

import { useCallback, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import Image from 'next/image'
import * as DialogPrimitive from '@radix-ui/react-dialog'
import { ChevronLeft, ChevronRight, ImageOff, X } from 'lucide-react'

export type ViewerPhoto = { photo_id: string; url: string | null }

const BAR_BUTTON =
  'flex size-11 items-center justify-center rounded-full text-white outline-none hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-white disabled:opacity-30'

/**
 * Full-screen photo viewer. Nothing is ever drawn over the photo: the bars sit
 * above and below it (beside it on a phone held sideways), and tapping the photo hides them. Swiping is native
 * scroll snapping, so pinch-zoom keeps working.
 */
export function RunnerPhotoViewer<T extends ViewerPhoto>({
  photos,
  initialIndex,
  alt,
  onClose,
  onClosed,
  children,
}: {
  photos: T[]
  initialIndex: number
  alt: string
  onClose: () => void
  /** Called with the last viewed position once focus can move back to the page. */
  onClosed: (index: number) => void
  /** The buttons for the photo on screen. */
  children: (photo: T) => ReactNode
}) {
  const [position, setPosition] = useState(initialIndex)
  const [showBars, setShowBars] = useState(true)
  const track = useRef<HTMLDivElement>(null)
  // The list gets shorter when the runner reports a photo.
  const index = Math.min(position, photos.length - 1)
  const photo = photos[index]

  // A callback ref, not an effect: the dialog mounts the track a render later.
  const mountTrack = useCallback(
    (element: HTMLDivElement | null) => {
      track.current = element
      if (element) element.scrollLeft = initialIndex * element.clientWidth
    },
    [initialIndex]
  )

  const goTo = (next: number) => {
    const element = track.current
    if (!element || next < 0 || next >= photos.length) return
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    element.scrollTo({ left: next * element.clientWidth, behavior: reduceMotion ? 'auto' : 'smooth' })
  }

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    event.preventDefault()
    goTo(index + (event.key === 'ArrowRight' ? 1 : -1))
  }

  return (
    <DialogPrimitive.Root open onOpenChange={(open) => !open && onClose()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black" />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          // Always dark, whatever the app theme: photos read best on black.
          className="dark fixed inset-0 z-50 grid grid-cols-[minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)_auto] bg-black text-foreground outline-none [@media(max-height:500px)]:grid-cols-[minmax(0,1fr)_auto] [@media(max-height:500px)]:grid-rows-[auto_minmax(0,1fr)]"
          onKeyDown={onKeyDown}
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            onClosed(index)
          }}
        >
          <DialogPrimitive.Title className="sr-only">Photo viewer</DialogPrimitive.Title>

          <div hidden={!showBars} className="row-start-1 pt-[env(safe-area-inset-top)] [@media(max-height:500px)]:col-start-2">
            <div className="flex h-14 items-center justify-between px-2">
              <DialogPrimitive.Close className={BAR_BUTTON} aria-label="Close">
                <X className="size-6" />
              </DialogPrimitive.Close>
              <div className="flex items-center">
                <button
                  type="button"
                  className={BAR_BUTTON}
                  aria-label="Previous photo"
                  aria-disabled={index === 0}
                  onClick={() => goTo(index - 1)}
                >
                  <ChevronLeft className={`size-6 ${index === 0 ? 'opacity-30' : ''}`} />
                </button>
                <span className="min-w-14 text-center text-[14px] tabular-nums text-white" aria-live="polite">
                  {index + 1} of {photos.length}
                </span>
                <button
                  type="button"
                  className={BAR_BUTTON}
                  aria-label="Next photo"
                  aria-disabled={index === photos.length - 1}
                  onClick={() => goTo(index + 1)}
                >
                  <ChevronRight className={`size-6 ${index === photos.length - 1 ? 'opacity-30' : ''}`} />
                </button>
              </div>
            </div>
          </div>

          <div
            ref={mountTrack}
            role="group"
            aria-label="Photos"
            tabIndex={0}
            onClick={() => setShowBars((value) => !value)}
            onScroll={(event) => {
              const { scrollLeft, clientWidth } = event.currentTarget
              // iOS bounces past the first photo, where scrollLeft is negative.
              if (clientWidth > 0) setPosition(Math.max(0, Math.round(scrollLeft / clientWidth)))
            }}
            className="row-start-2 flex min-h-0 snap-x snap-mandatory overflow-x-auto overflow-y-hidden overscroll-x-contain outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white [@media(max-height:500px)]:row-span-2 [@media(max-height:500px)]:row-start-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            {photos.map((item, i) => (
              <div
                key={item.photo_id}
                role="group"
                aria-label={`${i + 1} of ${photos.length}`}
                className="relative h-full w-full shrink-0 snap-center snap-always"
              >
                {item.url ? (
                  <Image
                    src={item.url}
                    alt={alt}
                    fill
                    sizes="100vw"
                    // The neighbours load early, so a swipe never lands on black.
                    loading={Math.abs(i - index) <= 1 ? 'eager' : 'lazy'}
                    draggable={false}
                    className="object-contain"
                  />
                ) : (
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-white/70">
                    <ImageOff className="size-8" />
                    <p className="text-[13px]">This photo could not be loaded.</p>
                  </div>
                )}
              </div>
            ))}
          </div>

          <div
            hidden={!showBars}
            className="row-start-3 max-h-[45dvh] overflow-y-auto pb-[env(safe-area-inset-bottom)] [@media(max-height:500px)]:col-start-2 [@media(max-height:500px)]:row-start-2 [@media(max-height:500px)]:max-h-none [@media(max-height:500px)]:w-72"
          >
            {/* Remounted per photo, so a report or a "saved" tick never carries over. The
                height is that of a photo with a main button, so swiping never moves the photo. */}
            <div
              key={photo.photo_id}
              className="mx-auto flex min-h-41 w-full max-w-md flex-col justify-end gap-3 px-4 pb-4 pt-3"
            >
              {children(photo)}
            </div>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}
