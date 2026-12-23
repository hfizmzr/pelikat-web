'use client'

import { useRef, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { AlertCircle, CheckCircle2, Loader2, RefreshCw, RotateCcw, Upload, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import {
  triggerPhotoProcessing,
  triggerPhotoProcessingForPrefix,
} from '@/components/events/actions'
import type { PhotoBatch } from '@/lib/photo-batches'
import { normalizePhotoOwner, type PhotoOwnerInput, type PhotoOwnerType } from '@/lib/photos'
import { PhotoOwnerFields } from '@/components/events/photo-owner-fields'

interface PhotoUploaderProps {
  eventId: string
  /**
   * Owner choices (Track 5). Organizers: their organization or a third
   * party; admins: Pelikat or a third party. The first is the default.
   */
  ownerChoices?: PhotoOwnerType[]
}

type UploadState = 'idle' | 'uploading' | 'queuing' | 'queued' | 'error'
type ExistingBatch = { id: string; prefix: string }

function getErrorMessage(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback
}

/** Reprocess confirmation dialog, shared by both uploader screens. */
function ReprocessConfirm({
  trigger,
  title,
  description,
  onConfirm,
}: {
  trigger: React.ReactNode
  title: string
  description: string
  onConfirm: () => void
}) {
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>{trigger}</AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction onClick={onConfirm}>
            Reprocess uploads
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

export function PhotoUploader({ eventId, ownerChoices = ['organizer', 'third_party'] }: PhotoUploaderProps) {
  const router = useRouter()
  const inputRef = useRef<HTMLInputElement>(null)
  const [state, setState] = useState<UploadState>('idle')
  const [progress, setProgress] = useState(0)
  const [uploadedCount, setUploadedCount] = useState(0)
  const [totalCount, setTotalCount] = useState(0)
  const [batchId, setBatchId] = useState<string | null>(null)
  const [queuedBatch, setQueuedBatch] = useState<PhotoBatch | null>(null)
  const [storagePaths, setStoragePaths] = useState<string[]>([])
  const [currentUserId, setCurrentUserId] = useState<string | null>(null)
  const [existingBatches, setExistingBatches] = useState<ExistingBatch[]>([])
  const [selectedExistingPrefix, setSelectedExistingPrefix] = useState<string | null>(null)
  const [isLoadingBatches, setIsLoadingBatches] = useState(false)
  const [showExistingTools, setShowExistingTools] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [isDragging, setIsDragging] = useState(false)
  const [isPending, startTransition] = useTransition()
  const [owner, setOwner] = useState<PhotoOwnerInput>({ type: ownerChoices[0] })
  // The owner the last upload was queued with, so a retry of the same
  // batch keeps it even if the form changed meanwhile.
  const [batchOwner, setBatchOwner] = useState<PhotoOwnerInput | undefined>(undefined)

  const checkedOwner = (): PhotoOwnerInput | null => {
    const result = normalizePhotoOwner(owner, { allowPelikat: ownerChoices.includes('pelikat') })
    if (!result.ok) {
      setErrorMsg(result.error)
      return null
    }
    return owner
  }

  const handleFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return
    const fileArray = Array.from(files)
    // Validate the owner before anything reaches storage.
    const uploadOwner = checkedOwner()
    if (!uploadOwner) {
      if (inputRef.current) inputRef.current.value = ''
      return
    }
    const supabase = createClient()
    const { data: userData, error: userError } = await supabase.auth.getUser()

    if (userError || !userData.user) {
      setState('error')
      setErrorMsg('You must be signed in to upload race photos.')
      return
    }

    const nextBatchId = crypto.randomUUID()
    setCurrentUserId(userData.user.id)

    setState('uploading')
    setTotalCount(fileArray.length)
    setUploadedCount(0)
    setProgress(0)
    setErrorMsg(null)
    setBatchId(nextBatchId)
    setQueuedBatch(null)
    setStoragePaths([])

    const paths: string[] = []

    try {
      for (let i = 0; i < fileArray.length; i++) {
        const file = fileArray[i]
        const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_')
        // The batch folder plus the index keep every path unique.
        const path = `${userData.user.id}/${eventId}/${nextBatchId}/${i}-${safeName}`

        const { error } = await supabase.storage
          .from('race-photos')
          .upload(path, file, { upsert: false })

        if (error) throw new Error(`Failed to upload ${file.name}: ${error.message}`)

        paths.push(path)
        setUploadedCount(i + 1)
        setProgress(Math.round(((i + 1) / fileArray.length) * 100))
      }

      setStoragePaths(paths)
    } catch (err: unknown) {
      setErrorMsg(getErrorMessage(err, 'Upload failed'))
      setState('error')
      return
    }

    setBatchOwner(uploadOwner)
    queueAutoTagging(() => triggerPhotoProcessing(eventId, paths, nextBatchId, uploadOwner))
  }

  // Both entry points only queue the batch; the photo worker tags it in the
  // background and the Processing Batches list tracks it (FR-16 / FR-20).
  const queueAutoTagging = (trigger: () => Promise<PhotoBatch>) => {
    setState('queuing')
    setErrorMsg(null)

    startTransition(async () => {
      try {
        setQueuedBatch(await trigger())
        setState('queued')
        router.refresh()
      } catch (err: unknown) {
        setErrorMsg(getErrorMessage(err, 'Could not queue AI tagging'))
        setState('error')
      }
    })
  }

  // Same batch id as the failed attempt: if Django did queue it, this
  // returns that batch instead of queuing the photos twice.
  const handleRetryQueue = () => {
    if (!batchId || storagePaths.length === 0) return

    queueAutoTagging(() => triggerPhotoProcessing(eventId, storagePaths, batchId, batchOwner))
  }

  const handleLoadExistingBatches = async () => {
    const supabase = createClient()
    const { data: userData, error: userError } = await supabase.auth.getUser()

    if (userError || !userData.user) {
      setState('error')
      setErrorMsg('You must be signed in to load existing uploads.')
      return
    }

    setIsLoadingBatches(true)
    setShowExistingTools(true)
    setErrorMsg(null)

    try {
      const eventPrefix = `${userData.user.id}/${eventId}`
      const { data, error } = await supabase.storage
        .from('race-photos')
        .list(eventPrefix, { limit: 1000 })

      if (error) throw new Error(error.message)

      const batches = (data ?? [])
        .filter((entry) => entry.name && !entry.name.includes('.'))
        .map((entry) => ({
          id: entry.name,
          prefix: `${eventPrefix}/${entry.name}`,
        }))

      setCurrentUserId(userData.user.id)
      setExistingBatches(batches)
      setSelectedExistingPrefix(eventPrefix)

      if (batches.length === 0) {
        setErrorMsg('No existing uploaded batches found for this event.')
      }
    } catch (err: unknown) {
      setErrorMsg(getErrorMessage(err, 'Could not load existing uploaded batches.'))
    } finally {
      setIsLoadingBatches(false)
    }
  }

  const handleRunExistingAutoTagging = async () => {
    if (!selectedExistingPrefix) {
      await handleLoadExistingBatches()
      return
    }

    // Photos already queued keep their owner; this one only applies to
    // uploads in the folder that were never queued.
    const prefixOwner = checkedOwner()
    if (!prefixOwner) return

    const nextBatchId = crypto.randomUUID()
    setBatchId(nextBatchId)
    setQueuedBatch(null)
    setStoragePaths([])
    setUploadedCount(0)
    setTotalCount(0)

    queueAutoTagging(() =>
      triggerPhotoProcessingForPrefix(eventId, selectedExistingPrefix, nextBatchId, prefixOwner)
    )
  }

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    setIsDragging(false)
    handleFiles(e.dataTransfer.files)
  }

  const handleReset = () => {
    setState('idle')
    setProgress(0)
    setUploadedCount(0)
    setTotalCount(0)
    setBatchId(null)
    setQueuedBatch(null)
    setStoragePaths([])
    setCurrentUserId(null)
    setExistingBatches([])
    setSelectedExistingPrefix(null)
    setIsLoadingBatches(false)
    setShowExistingTools(false)
    setErrorMsg(null)
    if (inputRef.current) inputRef.current.value = ''
  }

  const handleHideExistingTools = () => {
    setShowExistingTools(false)
    setExistingBatches([])
    setSelectedExistingPrefix(null)
    setErrorMsg(null)
  }

  return (
    <div className="space-y-4">
      <input
        ref={inputRef}
        type="file"
        multiple
        accept="image/jpeg,image/png,image/webp"
        className="hidden"
        onChange={(e) => handleFiles(e.target.files)}
      />

      {state === 'idle' && (
        <>
          <PhotoOwnerFields choices={ownerChoices} value={owner} onChange={setOwner} />
          {!showExistingTools && errorMsg && (
            <p className="text-sm text-destructive" role="alert">{errorMsg}</p>
          )}
          <div
            className={cn(
              'flex cursor-pointer flex-col items-center rounded-2xl border-2 border-dashed px-5 py-8 text-center transition-colors',
              isDragging ? 'border-primary bg-secondary text-secondary-foreground' : 'border-input bg-muted hover:bg-accent'
            )}
            onDragOver={(e) => { e.preventDefault(); setIsDragging(true) }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handleDrop}
            onClick={() => inputRef.current?.click()}
          >
            {/* The button is the keyboard way in; its click reaches the area around it. */}
            <Button type="button">
              <Upload aria-hidden="true" />
              Select photos
            </Button>
            <p className="mt-3 font-medium">or drop them here</p>
            <p className="mt-1 text-[13px] text-muted-foreground">JPG, PNG or WebP, up to 10 MB each</p>
          </div>

          {!showExistingTools ? (
            <Button
              variant="ghost"
              size="sm"
              type="button"
              className="w-full"
              onClick={handleLoadExistingBatches}
              disabled={isLoadingBatches || isPending}
            >
              {isLoadingBatches ? (
                <Loader2 aria-hidden="true" className="animate-spin" />
              ) : (
                <RotateCcw aria-hidden="true" />
              )}
              Reprocess existing uploads
            </Button>
          ) : (
            <section aria-labelledby="reprocess-title" className="space-y-3 rounded-2xl bg-muted p-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 id="reprocess-title" className="font-semibold">Reprocess existing uploads</h3>
                  <p className="mt-1 text-[13px] text-muted-foreground">
                    Choose one uploaded batch, or run AI tagging on all uploaded photos for this event. Photos
                    processed before keep their original owner and link.
                  </p>
                </div>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  type="button"
                  className="-mt-2 -mr-2"
                  onClick={handleHideExistingTools}
                  aria-label="Close existing upload controls"
                >
                  <X aria-hidden="true" />
                </Button>
              </div>

              <div className="flex gap-2">
                <Select
                  value={selectedExistingPrefix ?? undefined}
                  onValueChange={setSelectedExistingPrefix}
                  disabled={isLoadingBatches}
                >
                  <SelectTrigger aria-label="Uploaded batch" className="min-w-0 flex-1 bg-card">
                    <SelectValue placeholder="Choose uploaded batch" />
                  </SelectTrigger>
                  <SelectContent>
                    {currentUserId && (
                      <SelectItem value={`${currentUserId}/${eventId}`}>
                        All batches for this event
                      </SelectItem>
                    )}
                    {existingBatches.map((batch) => (
                      <SelectItem key={batch.id} value={batch.prefix}>
                        Batch {batch.id.slice(0, 8)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>

                <Button
                  variant="outline"
                  size="icon"
                  type="button"
                  onClick={handleLoadExistingBatches}
                  disabled={isLoadingBatches || isPending}
                  aria-label="Refresh the list of batches"
                >
                  <RefreshCw aria-hidden="true" className={isLoadingBatches ? 'animate-spin' : undefined} />
                </Button>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <ReprocessConfirm
                  trigger={
                    <Button size="sm" type="button" disabled={isPending || !selectedExistingPrefix}>
                      Reprocess uploads
                    </Button>
                  }
                  title="Reprocess uploads?"
                  description="This queues the selected upload folder for AI tagging again and replaces earlier AI tags for the same images. Tags you confirmed or rejected are kept, and runner galleries won't get duplicate photos."
                  onConfirm={handleRunExistingAutoTagging}
                />
                {existingBatches.length > 0 && (
                  <p className="text-[13px] text-muted-foreground">
                    {existingBatches.length} batch{existingBatches.length !== 1 ? 'es' : ''} found
                  </p>
                )}
              </div>

              {errorMsg && (
                <p role="alert" className="text-sm text-destructive">{errorMsg}</p>
              )}
            </section>
          )}
        </>
      )}

      {(state === 'uploading' || state === 'queuing') && (
        <div role="status" className="space-y-4 rounded-2xl bg-muted p-5">
          <div className="flex items-center gap-3">
            <Loader2 aria-hidden="true" className="size-5 shrink-0 animate-spin text-primary" />
            <div>
              <p className="font-semibold">
                {state === 'uploading'
                  ? `Uploading photos… (${uploadedCount}/${totalCount})`
                  : 'Queuing photos for AI tagging…'}
              </p>
              <p className="text-[13px] text-muted-foreground">
                {state === 'uploading' ? 'Please keep this page open until the upload finishes' : 'Almost done'}
              </p>
            </div>
          </div>
          {state === 'uploading' && <Progress value={progress} aria-label="Photos uploaded" />}
        </div>
      )}

      {state === 'queued' && (
        <div className="space-y-4 rounded-2xl bg-success/12 p-5">
          <div className="flex items-start gap-3">
            <CheckCircle2 aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-success" />
            <div role="status">
              <p className="font-semibold text-success">
                {queuedBatch?.total ?? 0} photo{queuedBatch?.total !== 1 ? 's' : ''} queued for AI tagging
              </p>
              {batchId && <p className="text-[13px]">Batch {batchId.slice(0, 8)}</p>}
              <p className="mt-1 text-sm">
                You can leave this page. Progress and results show under Processing batches.
              </p>
            </div>
          </div>
          <Button variant="secondary" size="sm" onClick={handleReset}>
            Upload more photos
          </Button>
        </div>
      )}

      {state === 'error' && (
        <div className="space-y-4 rounded-2xl bg-destructive/10 p-5">
          <div role="alert" className="flex items-start gap-3 text-destructive">
            <AlertCircle aria-hidden="true" className="mt-0.5 size-5 shrink-0" />
            <div className="min-w-0">
              <p className="font-semibold">
                {storagePaths.length > 0 || currentUserId ? 'Could not queue AI tagging' : 'Upload failed'}
              </p>
              <p className="text-sm wrap-break-word">{errorMsg}</p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {storagePaths.length > 0 && (
              <Button size="sm" onClick={handleRetryQueue} disabled={isPending}>
                {isPending && <Loader2 aria-hidden="true" className="animate-spin" />}
                Retry Queuing
              </Button>
            )}
            <ReprocessConfirm
              trigger={
                <Button variant="outline" size="sm" disabled={isPending || !selectedExistingPrefix}>
                  Reprocess existing uploads
                </Button>
              }
              title="Run auto tagging again?"
              description="This queues the selected upload folder for AI tagging again. Tags you confirmed or rejected are kept."
              onConfirm={handleRunExistingAutoTagging}
            />
            <Button variant="outline" size="sm" onClick={handleReset}>
              Upload different photos
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}
