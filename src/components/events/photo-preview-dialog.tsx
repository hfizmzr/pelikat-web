'use client'

import { useEffect, useRef, useState } from 'react'
import type { PointerEvent, ReactNode, WheelEvent } from 'react'
import Image from 'next/image'
import Link from 'next/link'
import { ChevronLeft, ChevronRight, ImageIcon, Maximize2, RotateCcw, ZoomIn, ZoomOut } from 'lucide-react'
import { WATERMARKED_PHOTOS_BUCKET } from '@/lib/photo-signed-urls'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'

interface PhotoPreviewDialogProps {
  src: string | null
  alt: string
  title?: string
  description?: string
  sizes: string
  thumbnailClassName: string
  thumbnailImageClassName?: string
  previewImageClassName?: string
  details?: ReactNode
  triggerId?: string
  previousTriggerId?: string
  nextTriggerId?: string
  previousHref?: string
  nextHref?: string
  children?: ReactNode
}

const MIN_ZOOM = 1
const MAX_ZOOM = 4
const ZOOM_STEP = 0.25

export function PhotoPreviewDialog({
  src,
  alt,
  title = 'Photo preview',
  description,
  sizes,
  thumbnailClassName,
  thumbnailImageClassName,
  previewImageClassName,
  details,
  triggerId,
  previousTriggerId,
  nextTriggerId,
  previousHref,
  nextHref,
  children,
}: PhotoPreviewDialogProps) {
  const [open, setOpen] = useState(false)
  const [zoom, setZoom] = useState(MIN_ZOOM)
  const [hasMoved, setHasMoved] = useState(false)
  const [isDragging, setIsDragging] = useState(false)
  const imageLayerRef = useRef<HTMLDivElement>(null)
  const animationFrameRef = useRef<number | null>(null)
  const zoomRef = useRef(MIN_ZOOM)
  const offsetRef = useRef({ x: 0, y: 0 })
  const dragStartRef = useRef<{
    pointerId: number
    x: number
    y: number
    offsetX: number
    offsetY: number
  } | null>(null)

  useEffect(() => {
    return () => {
      if (animationFrameRef.current != null) {
        cancelAnimationFrame(animationFrameRef.current)
      }
    }
  }, [])

  function applyTransform() {
    if (animationFrameRef.current != null) return

    animationFrameRef.current = requestAnimationFrame(() => {
      animationFrameRef.current = null
      const imageLayer = imageLayerRef.current

      if (!imageLayer) return

      const { x, y } = offsetRef.current
      imageLayer.style.transform = `translate3d(${x}px, ${y}px, 0) scale(${zoomRef.current})`
    })
  }

  function resetZoom() {
    zoomRef.current = MIN_ZOOM
    offsetRef.current = { x: 0, y: 0 }
    dragStartRef.current = null
    setZoom(MIN_ZOOM)
    setHasMoved(false)
    setIsDragging(false)
    applyTransform()
  }

  function openLinkedPreview(triggerId: string) {
    setOpen(false)
    resetZoom()
    window.setTimeout(() => {
      document.getElementById(triggerId)?.click()
    }, 0)
  }

  function setZoomLevel(nextZoom: number) {
    const clampedZoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, nextZoom))
    zoomRef.current = clampedZoom
    setZoom(clampedZoom)

    if (clampedZoom === MIN_ZOOM) {
      offsetRef.current = { x: 0, y: 0 }
      dragStartRef.current = null
      setHasMoved(false)
      setIsDragging(false)
    }

    applyTransform()
  }

  function handleWheel(event: WheelEvent<HTMLDivElement>) {
    event.preventDefault()
    const direction = event.deltaY > 0 ? -ZOOM_STEP : ZOOM_STEP
    setZoomLevel(Number((zoomRef.current + direction).toFixed(2)))
  }

  function handlePointerDown(event: PointerEvent<HTMLDivElement>) {
    if (zoomRef.current <= MIN_ZOOM) return

    event.currentTarget.setPointerCapture(event.pointerId)
    dragStartRef.current = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      offsetX: offsetRef.current.x,
      offsetY: offsetRef.current.y,
    }
    setIsDragging(true)
  }

  function handlePointerMove(event: PointerEvent<HTMLDivElement>) {
    const dragStart = dragStartRef.current

    if (!dragStart || dragStart.pointerId !== event.pointerId) return

    offsetRef.current = {
      x: dragStart.offsetX + event.clientX - dragStart.x,
      y: dragStart.offsetY + event.clientY - dragStart.y,
    }

    if (!hasMoved) setHasMoved(true)
    applyTransform()
  }

  function handlePointerUp(event: PointerEvent<HTMLDivElement>) {
    if (dragStartRef.current?.pointerId === event.pointerId) {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId)
      }

      dragStartRef.current = null
      setIsDragging(false)
    }
  }

  if (!src) {
    return (
      <div className={thumbnailClassName}>
        <div className="absolute inset-0 flex items-center justify-center">
          <ImageIcon aria-hidden="true" className="size-10 text-muted-foreground" />
        </div>
        {children}
      </div>
    )
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        setOpen(nextOpen)
        if (!nextOpen) resetZoom()
      }}
    >
      <DialogTrigger asChild>
        <button
          id={triggerId}
          type="button"
          className={cn(
            thumbnailClassName,
            'group block overflow-hidden text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:ring-inset'
          )}
          aria-label={`Open larger view: ${alt}`}
        >
          {/* Watermarked copies are resized once: photo-signed-urls.ts keeps their link stable. An original's link
              changes per view, so it would be resized again every time. */}
          <Image
            src={src}
            alt={alt}
            fill
            unoptimized={!src.includes(`/${WATERMARKED_PHOTOS_BUCKET}/`)}
            className={cn('transition duration-200 group-hover:scale-[1.01]', thumbnailImageClassName)}
            sizes={sizes}
          />
          <span className="pointer-events-none absolute top-3 left-3 rounded-full bg-black/60 p-2 text-white opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
            <Maximize2 aria-hidden="true" className="size-4" />
          </span>
          {children}
        </button>
      </DialogTrigger>
      <DialogContent className="flex max-h-[calc(100dvh-1.5rem)] max-w-[calc(100vw-1.5rem)] flex-col gap-3 p-3 sm:max-w-7xl">
        <DialogHeader className="sr-only">
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description ?? alt}</DialogDescription>
        </DialogHeader>
        {/* The right side stays free for the dialog's close button. */}
        <div className="flex items-center justify-between gap-2 pr-11">
          <div role="group" aria-label="Zoom" className="flex items-center">
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              onClick={() => setZoomLevel(Number((zoomRef.current - ZOOM_STEP).toFixed(2)))}
              disabled={zoom <= MIN_ZOOM}
              aria-label="Zoom out"
            >
              <ZoomOut aria-hidden="true" />
            </Button>
            <span className="min-w-11 text-center text-sm font-medium tabular-nums">{Math.round(zoom * 100)}%</span>
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              onClick={() => setZoomLevel(Number((zoomRef.current + ZOOM_STEP).toFixed(2)))}
              disabled={zoom >= MAX_ZOOM}
              aria-label="Zoom in"
            >
              <ZoomIn aria-hidden="true" />
            </Button>
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              onClick={resetZoom}
              disabled={zoom === MIN_ZOOM && !hasMoved}
              aria-label="Reset zoom"
            >
              <RotateCcw aria-hidden="true" />
            </Button>
          </div>
          <div className="flex items-center gap-1">
            {previousTriggerId ? (
              <Button type="button" size="sm" variant="secondary" onClick={() => openLinkedPreview(previousTriggerId)}>
                <ChevronLeft aria-hidden="true" />
                <span className="max-sm:sr-only">Previous</span>
              </Button>
            ) : previousHref ? (
              <Button asChild size="sm" variant="secondary">
                <Link href={previousHref}>
                  <ChevronLeft aria-hidden="true" />
                  <span className="max-sm:sr-only">Previous page</span>
                </Link>
              </Button>
            ) : null}
            {nextTriggerId ? (
              <Button type="button" size="sm" variant="secondary" onClick={() => openLinkedPreview(nextTriggerId)}>
                <span className="max-sm:sr-only">Next</span>
                <ChevronRight aria-hidden="true" />
              </Button>
            ) : nextHref ? (
              <Button asChild size="sm" variant="secondary">
                <Link href={nextHref}>
                  <span className="max-sm:sr-only">Next page</span>
                  <ChevronRight aria-hidden="true" />
                </Link>
              </Button>
            ) : null}
          </div>
        </div>
        <div className={cn('grid min-h-0 gap-3 overflow-y-auto', details && 'lg:grid-cols-[minmax(0,1fr)_380px]')}>
          <div
            className={cn(
              'relative w-full touch-none overflow-hidden rounded-2xl bg-black',
              // On a phone the details need room under the photo.
              details ? 'h-[50dvh] lg:h-[82dvh]' : 'h-[82dvh]',
              zoom > MIN_ZOOM && (isDragging ? 'cursor-grabbing' : 'cursor-grab')
            )}
            onDoubleClick={() => (zoomRef.current > MIN_ZOOM ? resetZoom() : setZoomLevel(2))}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            onWheel={handleWheel}
          >
            <div ref={imageLayerRef} className="absolute inset-0 will-change-transform">
              <Image
                src={src}
                alt={alt}
                fill
                unoptimized
                draggable={false}
                className={cn('select-none object-contain', previewImageClassName)}
                sizes="100vw"
              />
            </div>
          </div>
          {details && (
            <div className="p-1 lg:max-h-[82dvh] lg:overflow-y-auto">
              {details}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
