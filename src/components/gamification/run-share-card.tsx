'use client'

// Share card button + preview dialog: renders the run card on a hidden canvas
// when the dialog opens and shows it over a dark surface so the transparent
// PNG reads correctly. Canvas/color work stays in effects and handlers so SSR
// and hydration never touch it (same guard style as the other client comps).

import { useEffect, useRef, useState } from 'react'
import { Download, Share2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { drawRunCard, cardToBlob, resolvePrimaryColor, type GpsPoint } from '@/lib/run-card'

export function RunShareCard({
  distanceKm,
  durationSec,
  paceMinKm,
  gpsPoints,
  runId,
}: {
  distanceKm: number
  durationSec: number
  paceMinKm: number
  gpsPoints?: GpsPoint[]
  runId?: string
}) {
  const [open, setOpenState] = useState(false)
  const [dataUrl, setDataUrl] = useState<string | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)

  const setOpen = (next: boolean) => {
    setOpenState(next)
    // Free the base64 preview as soon as the dialog closes — it is ~MB-scale
    // per card and would otherwise be retained for every row's lifetime.
    if (!next) setDataUrl(null)
  }

  useEffect(() => {
    if (!open) return
    const canvas = canvasRef.current
    if (!canvas) return
    try {
      drawRunCard(canvas, {
        distanceKm,
        durationSec,
        paceMinKm,
        gpsPoints,
        primaryColor: resolvePrimaryColor(),
      })
    } catch (err) {
      // A render failure must never break the dialog — the stats are on the
      // page already, this is a share convenience.
      console.error('Failed to render run card', err)
      return
    }
    try {
      setDataUrl(canvas.toDataURL('image/png'))
    } catch {
      // No real 2D backend (jsdom, sandboxed browsers) — canvas preview only.
    }
  }, [open, distanceKm, durationSec, paceMinKm, gpsPoints])

  const toPngDataUrl = (): string | null => {
    const canvas = canvasRef.current
    if (!canvas) return null
    try {
      return canvas.toDataURL('image/png')
    } catch {
      return null
    }
  }

  const handleDownload = () => {
    const href = dataUrl ?? toPngDataUrl()
    if (!href) {
      toast.error('Could not render the card image')
      return
    }
    const link = document.createElement('a')
    link.download = `run-card-${runId ?? Date.now()}.png`
    link.href = href
    link.click()
  }

  const handleShare = async () => {
    const canvas = canvasRef.current
    if (!canvas) return
    let blob: Blob | null = null
    try {
      blob = await cardToBlob(canvas)
    } catch {
      // No real canvas backend — fall through to the download fallback.
    }
    if (blob && navigator.share) {
      try {
        await navigator.share({
          title: 'My run',
          files: [new File([blob], 'run-card.png', { type: 'image/png' })],
        })
        return
      } catch (err) {
        // User cancelled the share sheet — treat as done; anything else falls
        // back to the download below (pattern from bib-action-buttons.tsx).
        if (err instanceof DOMException && err.name === 'AbortError') return
      }
    }
    handleDownload()
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {/* Drawing surface lives outside the Radix portal — the portal mounts
          after the parent's effects flush, so a ref inside DialogContent would
          still be null on first open. The dialog shows the <img> preview. */}
      <canvas ref={canvasRef} width={1080} height={1350} className="hidden" aria-hidden="true" />
      <DialogTrigger asChild>
        <Button variant="outline" className="w-full">
          <Share2 className="size-[18px]" />
          View share card
        </Button>
      </DialogTrigger>
      <DialogContent className="bg-zinc-900 border-white/10 max-w-sm">
        <DialogHeader>
          <DialogTitle className="text-white">Run share card</DialogTitle>
        </DialogHeader>
        {/* Dark surface behind the transparent PNG so the card reads like it
            will when shared over photos/feeds. */}
        <div className="rounded-lg bg-zinc-800 p-2">
          {dataUrl && (
            <img src={dataUrl} alt="Run share card preview" className="w-full h-auto" />
          )}
        </div>
        <div className="flex gap-2">
          <Button variant="outline" className="flex-1" onClick={handleDownload}>
            <Download className="size-[18px]" />
            Download
          </Button>
          <Button className="flex-1" onClick={() => void handleShare()}>
            <Share2 className="size-[18px]" />
            Share
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
