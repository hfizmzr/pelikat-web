'use client'

import { Check, CircleAlert, Download, Flag, LoaderCircle, Share2, X, type LucideIcon } from "lucide-react"
import { useActionState, useEffect, useRef, useState } from 'react'
import { useFormStatus } from 'react-dom'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  requestRunnerPhotoReview,
  type ReviewPhotoActionState,
} from '@/components/events/actions'

interface RunnerPhotoActionsProps {
  imageUrl: string | null
  fileName: string
  eventId?: string
  photoTagId?: string
}

const initialReviewState: ReviewPhotoActionState = { status: 'idle' }

function ReviewButtons({ onCancel }: { onCancel: () => void }) {
  const { pending } = useFormStatus()

  return (
    <DialogFooter>
      <Button type="button" variant="ghost" size="lg" onClick={onCancel} disabled={pending}>
        Cancel
      </Button>
      <Button type="submit" variant="destructive" size="lg" disabled={pending}>
        {pending ? <LoaderCircle aria-hidden="true" className="animate-spin" /> : <Flag aria-hidden="true" />}
        {pending ? 'Sending...' : 'Send to review'}
      </Button>
    </DialogFooter>
  )
}

const ACTION_BUTTON =
  'flex h-11 flex-1 items-center justify-center gap-2 rounded-full text-sm font-medium text-foreground outline-none transition-colors hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50'

/** The action's icon, or how the last try went. */
function ActionIcon({ icon: Icon, busy, feedback }: { icon: LucideIcon; busy: boolean; feedback: boolean | null }) {
  if (busy) return <LoaderCircle className="size-[18px] animate-spin" />
  if (feedback === true) return <Check className="size-[18px] text-success" />
  if (feedback === false) return <X className="size-[18px] text-destructive" />
  return <Icon className="size-[18px]" />
}

export function RunnerPhotoActions({
  imageUrl,
  fileName,
  eventId,
  photoTagId,
}: RunnerPhotoActionsProps) {
  const router = useRouter()
  const [feedback, setFeedback] = useState<{ action: 'download' | 'share'; ok: boolean } | null>(null)
  const [isDownloading, setIsDownloading] = useState(false)
  const [isSharing, setIsSharing] = useState(false)
  const [showReviewModal, setShowReviewModal] = useState(false)
  const [reviewState, reviewAction, isSendingReview] = useActionState(requestRunnerPhotoReview, initialReviewState)
  const notMeButton = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (reviewState.status === 'success') {
      setShowReviewModal(false)
      router.refresh()
    }
  }, [reviewState.status, router])

  const resetFeedback = () => {
    window.setTimeout(() => setFeedback(null), 1500)
  }

  const fetchPhotoBlob = async () => {
    if (!imageUrl) throw new Error('Photo is not available yet.')
    const response = await fetch(imageUrl)
    if (!response.ok) {
      throw new Error('Could not load photo.')
    }
    return response.blob()
  }

  const handleDownload = async () => {
    if (!imageUrl || isDownloading) return
    setIsDownloading(true)
    setFeedback(null)
    try {
      const blob = await fetchPhotoBlob()
      const blobUrl = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = blobUrl
      link.download = fileName
      document.body.appendChild(link)
      link.click()
      link.remove()
      URL.revokeObjectURL(blobUrl)
      setFeedback({ action: 'download', ok: true })
    } catch {
      setFeedback({ action: 'download', ok: false })
    } finally {
      setIsDownloading(false)
      resetFeedback()
    }
  }

  const handleShare = async () => {
    if (!imageUrl || isSharing) return
    setIsSharing(true)
    setFeedback(null)
    try {
      const blob = await fetchPhotoBlob()
      const file = new File([blob], fileName, {
        type: blob.type || 'image/jpeg',
      })
      if (navigator.canShare?.({ files: [file] }) && navigator.share) {
        await navigator.share({ title: fileName, files: [file] })
      } else if (navigator.share) {
        await navigator.share({ title: fileName, url: imageUrl })
      } else {
        await navigator.clipboard.writeText(imageUrl)
      }
      setFeedback({ action: 'share', ok: true })
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        setFeedback(null)
      } else {
        setFeedback({ action: 'share', ok: false })
      }
    } finally {
      setIsSharing(false)
      resetFeedback()
    }
  }

  return (
    <>
      <div className="flex gap-2">
        <button
          type="button"
          disabled={!imageUrl || isDownloading}
          onClick={handleDownload}
          title="Download photo"
          className={ACTION_BUTTON}
        >
          <ActionIcon icon={Download} busy={isDownloading} feedback={feedback?.action === 'download' ? feedback.ok : null} />
          Save
        </button>
        <button
          type="button"
          disabled={!imageUrl || isSharing}
          onClick={handleShare}
          title="Share photo"
          className={ACTION_BUTTON}
        >
          <ActionIcon icon={Share2} busy={isSharing} feedback={feedback?.action === 'share' ? feedback.ok : null} />
          Share
        </button>
        {eventId && photoTagId && (
          <button
            ref={notMeButton}
            type="button"
            onClick={() => setShowReviewModal(true)}
            title="Not me? Send back to organizer review"
            className={ACTION_BUTTON}
          >
            <Flag className="size-[18px]" />
            Not me
          </button>
        )}
      </div>

      {eventId && photoTagId && (
        // Stays open while sending, so a failure is never missed.
        <Dialog open={showReviewModal} onOpenChange={(open) => !isSendingReview && setShowReviewModal(open)}>
          <DialogContent
            showCloseButton={!isSendingReview}
            // Without this, focus lands outside the viewer and its arrow keys stop working.
            onCloseAutoFocus={(event) => {
              event.preventDefault()
              notMeButton.current?.focus()
            }}
          >
            <DialogHeader>
              <DialogTitle className="px-8 text-balance sm:pl-0">Send this photo back to review?</DialogTitle>
              <DialogDescription>
                Use this if the photo is not you or the BIB was mislabeled. It will disappear from your gallery and
                return to the organizer review queue.
              </DialogDescription>
            </DialogHeader>
            <form action={reviewAction} className="flex flex-col gap-4">
              <input type="hidden" name="eventId" value={eventId} />
              <input type="hidden" name="photoTagId" value={photoTagId} />
              {reviewState.status === 'error' && reviewState.message && (
                <p role="alert" className="flex items-center gap-2.5 rounded-xl bg-destructive/10 p-4 text-sm text-destructive">
                  <CircleAlert aria-hidden="true" className="size-5 shrink-0" />
                  {reviewState.message}
                </p>
              )}
              <ReviewButtons onCancel={() => setShowReviewModal(false)} />
            </form>
          </DialogContent>
        </Dialog>
      )}
    </>
  )
}
