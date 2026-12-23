'use client'

import { Camera, CircleAlert, CloudUpload, FolderOpen, LoaderCircle, ShieldCheck, Trash2, TriangleAlert } from "lucide-react"
import { useState, useRef, useCallback } from 'react'
import { Notice } from '@/components/app/notice'
import { SectionCard } from '@/components/app/section-card'
import { Button } from '@/components/ui/button'
import { deleteDocument } from '@/lib/actions/account'

interface Props {
  /** Non-empty when the profile preconditions fail — upload is blocked. */
  uploadBlocked?: string | null
  currentDocument: {
    path: string | null
    mime: string | null
  }
  /** Fires 'stored' after a successful upload, null after a delete. */
  onDocumentChange?: (path: string | null) => void
}

const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024

export default function DocumentCapture({ currentDocument, uploadBlocked = null, onDocumentChange }: Props) {
  const fileInputRef = useRef<HTMLInputElement>(null)
  const cameraInputRef = useRef<HTMLInputElement>(null)

  const [rawFile, setRawFile] = useState<File | null>(null)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [encrypting, setEncrypting] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [warnings, setWarnings] = useState<string[]>([])
  const [needsReview, setNeedsReview] = useState(false)
  const [hasDocument, setHasDocument] = useState(!!currentDocument.path)

  const resizeImage = useCallback(
    (file: File): Promise<Blob> => {
      return new Promise((resolve, reject) => {
        const img = new Image()
        const url = URL.createObjectURL(file)
        img.onload = () => {
          URL.revokeObjectURL(url)
          const maxDim = 1920
          let { width, height } = img
          if (width > maxDim || height > maxDim) {
            const ratio = Math.min(maxDim / width, maxDim / height)
            width = Math.round(width * ratio)
            height = Math.round(height * ratio)
          }
          const canvas = document.createElement('canvas')
          canvas.width = width
          canvas.height = height
          const ctx = canvas.getContext('2d')!
          ctx.drawImage(img, 0, 0, width, height)
          canvas.toBlob(
            (blob) => {
              if (blob) resolve(blob)
              else reject(new Error('Canvas toBlob failed'))
            },
            'image/jpeg',
            0.85
          )
        }
        img.onerror = () => reject(new Error('Failed to load image'))
        img.src = url
      })
    },
    []
  )

  const handleFile = useCallback(
    async (file: File) => {
      if (uploadBlocked) {
        setError(uploadBlocked)
        return
      }
      setError(null)
      setWarnings([])
      setNeedsReview(false)
      if (file.size > MAX_DOCUMENT_BYTES) {
        setError(
          `File is too large (${(file.size / (1024 * 1024)).toFixed(1)}MB). The maximum size is 10MB.`
        )
        return
      }
      setRawFile(file)
      setPreviewUrl(URL.createObjectURL(file))
    },
    [uploadBlocked]
  )

  const handleUpload = async () => {
    if (!rawFile) return
    if (uploadBlocked) {
      setError(uploadBlocked)
      return
    }

    setEncrypting(true)
    setError(null)
    setWarnings([])
    setNeedsReview(false)

    try {
      const resized = await resizeImage(rawFile)

      const formData = new FormData()
      formData.append('document', resized, 'ic.jpg')

      const response = await fetch('/api/documents/encrypt', {
        method: 'POST',
        body: formData,
      })

      const result = await response.json()

      if (!response.ok) {
        throw new Error(result.error || 'Upload failed')
      }

      // The route records document_path/mime/uploaded_at/ic_encrypted on the
      // runner's profile server-side — no client-supplied bucket fields.
      const resultWarnings: string[] = Array.isArray(result.warnings)
        ? result.warnings
        : []
      setWarnings(resultWarnings)
      setNeedsReview(result.needs_review === true)

      setHasDocument(true)
      setRawFile(null)
      onDocumentChange?.('stored')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed')
    } finally {
      setEncrypting(false)
    }
  }

  const handleDelete = async () => {
    setDeleting(true)
    setError(null)
    setWarnings([])

    try {
      await deleteDocument()
      setHasDocument(false)
      onDocumentChange?.(null)
      setNeedsReview(false)
      setPreviewUrl(null)
      setRawFile(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delete failed')
    } finally {
      setDeleting(false)
    }
  }

  return (
    <SectionCard
      title="Identification document"
      description={
        <>
          Document Pre-Check (for Race Insurance &amp; REPC). Upload a photo of
          your IC or Passport. Details are pre-checked automatically — values
          are pre-checked, not officially verified.
        </>
      }
    >
      {hasDocument ? (
        <>
          <Notice tone="success" icon={ShieldCheck}>Document securely stored</Notice>
          {needsReview && <Notice tone="warn" icon={TriangleAlert} role="status">Document needs review</Notice>}
          {warnings.map((w) => (
            <Notice key={w} tone="warn" icon={TriangleAlert}>{w}</Notice>
          ))}
          <Button
            variant="outline"
            onClick={handleDelete}
            disabled={deleting}
            className="w-full border-destructive text-destructive hover:bg-destructive/10 hover:text-destructive"
          >
            {deleting ? <LoaderCircle className="animate-spin" /> : <Trash2 />}
            {deleting ? 'Removing...' : 'Remove document'}
          </Button>
        </>
      ) : previewUrl ? (
        <>
          <div className="overflow-hidden rounded-2xl bg-muted">
            {/* Local blob preview — next/image adds no benefit for object URLs */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={previewUrl} alt="IC/Passport preview" className="max-h-60 w-full object-contain" />
          </div>
          <div className="flex gap-2">
            <Button onClick={handleUpload} disabled={encrypting || !!uploadBlocked} className="flex-1">
              {encrypting ? <LoaderCircle className="animate-spin" /> : <CloudUpload />}
              {encrypting ? 'Validating...' : 'Save document'}
            </Button>
            <Button
              variant="outline"
              onClick={() => {
                setRawFile(null)
                setPreviewUrl(null)
              }}
              disabled={encrypting}
            >
              Cancel
            </Button>
          </div>
        </>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-2">
            <Button
              variant="secondary"
              onClick={() => fileInputRef.current?.click()}
              disabled={!!uploadBlocked}
              className="h-20 flex-col rounded-2xl"
            >
              <FolderOpen className="size-6" />
              Upload file
            </Button>
            <Button
              variant="secondary"
              onClick={() => cameraInputRef.current?.click()}
              disabled={!!uploadBlocked}
              className="h-20 flex-col rounded-2xl"
            >
              <Camera className="size-6" />
              Take photo
            </Button>
          </div>

          {uploadBlocked && <p className="text-sm text-muted-foreground">{uploadBlocked}</p>}

          <input
            ref={fileInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0]
              if (file) handleFile(file)
              e.target.value = ''
            }}
          />

          <input
            ref={cameraInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0]
              if (file) handleFile(file)
              e.target.value = ''
            }}
          />

          <p className="text-[13px] text-pretty text-muted-foreground">
            Accepted formats: JPEG, PNG, WebP. Max 10MB. Image will be resized and pre-checked before storage.
          </p>
        </>
      )}

      {error && <Notice tone="error" icon={CircleAlert} role="alert">{error}</Notice>}
    </SectionCard>
  )
}
