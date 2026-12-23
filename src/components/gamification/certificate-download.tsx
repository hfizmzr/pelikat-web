'use client'

import { useState } from 'react'
import { Download, LoaderCircle, Share2 } from 'lucide-react'
import { generateBadgeCertificate } from '@/lib/actions/cert'
import { CertDownloadButton } from '@/components/gamification/cert-download-button'
import { Button, buttonVariants } from '@/components/ui/button'
import { cn } from '@/lib/utils'

export interface BadgeCertificate {
  runnerId: string
  badgeKey: string
  eventId?: string | null
  badgeName: string
}

function certFilename(badgeName: string) {
  const slug = badgeName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
  return `pelikat-${slug || 'badge'}-certificate.png`
}

export function BadgeCertificateButton({ badge }: { badge: BadgeCertificate }) {
  const [sharing, setSharing] = useState(false)
  const [shareLabel, setShareLabel] = useState<string | null>(null)

  const flashLabel = (label: string) => {
    setShareLabel(label)
    setTimeout(() => setShareLabel(null), 2500)
  }

  // FR-65: share the generated certificate PNG directly so recipients don't
  // need a login (unlike /runner/badges). Falls back to downloading the image
  // when Web Share files isn't supported, or copying the 24h signed link if
  // fetching the PNG blob fails (e.g. CORS/network).
  const handleShare = async () => {
    if (sharing) return
    setSharing(true)
    setShareLabel(null)

    let certUrl: string
    try {
      certUrl = await generateBadgeCertificate(badge)
    } catch {
      flashLabel('Could not share')
      setSharing(false)
      return
    }

    const filename = certFilename(badge.badgeName)
    let blob: Blob | null = null
    try {
      const res = await fetch(certUrl)
      if (res.ok) blob = await res.blob()
    } catch {
      // fall through to signed-link fallback below
    }

    if (blob) {
      const file = new File([blob], filename, { type: blob.type || 'image/png' })
      if (navigator.share && navigator.canShare?.({ files: [file] })) {
        try {
          await navigator.share({
            title: `${badge.badgeName} - Pelikat`,
            text: `I earned the ${badge.badgeName} badge on Pelikat`,
            files: [file],
          })
          setSharing(false)
          return
        } catch (err) {
          // User cancelling the share sheet is not an error — skip fallback download.
          if ((err as { name?: string } | null)?.name === 'AbortError') {
            setSharing(false)
            return
          }
          // Any other share failure (e.g. NotAllowedError, DataError): fall
          // through to download the already-fetched PNG instead of failing.
        }
      }

      const objectUrl = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = objectUrl
      a.download = filename
      a.click()
      // Defer revoke so iOS/Safari WebKit finishes starting the download.
      setTimeout(() => URL.revokeObjectURL(objectUrl), 1000)
      flashLabel('Image saved to share')
      setSharing(false)
      return
    }

    if (navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(certUrl)
        flashLabel('Link copied (24h)')
      } catch {
        flashLabel('Could not share')
      }
    } else {
      flashLabel('Could not share')
    }
    setSharing(false)
  }

  return (
    <div className="flex flex-wrap items-start gap-2">
      <CertDownloadButton
        action={generateBadgeCertificate}
        input={badge}
        label="Download certificate"
        icon={<Download className="size-4" />}
        iconClassName="size-4"
        buttonClassName={cn(buttonVariants({ variant: 'secondary' }), 'w-full')}
        linkClassName="mt-2 block text-center text-sm text-primary underline underline-offset-4"
        errorClassName="mt-2 text-center text-sm text-destructive"
        wrapperClassName="flex-auto"
      />
      <Button variant="outline" onClick={handleShare} disabled={sharing} className="flex-auto">
        {sharing ? <LoaderCircle className="animate-spin" /> : <Share2 />}
        {sharing ? 'Preparing…' : (shareLabel ?? 'Share')}
      </Button>
    </div>
  )
}
