'use client'

import { useEffect, useId, useMemo, useState } from 'react'
import { Camera, RotateCcw, ShieldCheck } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { validateRepresentative, type RepcPreview, type RepresentativeInput } from '@/lib/repc'
import { downscaleImage } from '@/components/repc/repc-client'

type Props = {
  preview: RepcPreview
  busy?: boolean
  error?: string | null
  onSubmit: (input: RepresentativeInput, photos: { face: Blob; ic: Blob }) => void
  onCancel: () => void
}

function PhotoCapture({
  label,
  hint,
  facing,
  photo,
  onPhoto,
  disabled,
}: {
  label: string
  hint: string
  facing: 'user' | 'environment'
  photo: Blob | null
  onPhoto: (photo: Blob | null) => void
  disabled: boolean
}) {
  const id = useId()
  // One object URL per photo, released when the photo changes or the form closes.
  const url = useMemo(
    () => (photo && typeof URL.createObjectURL === 'function' ? URL.createObjectURL(photo) : null),
    [photo]
  )
  useEffect(() => () => {
    if (url) URL.revokeObjectURL(url)
  }, [url])

  return (
    <div className="space-y-2 rounded-2xl has-[input:focus-visible]:ring-[3px] has-[input:focus-visible]:ring-ring/50">
      <Label htmlFor={id}>{label} *</Label>
      {photo ? (
        <div className="flex items-center gap-3">
          {url ? (
            // eslint-disable-next-line @next/next/no-img-element -- local blob preview, never uploaded from here
            <img src={url} alt={`${label} preview`} className="size-24 rounded-2xl object-cover" />
          ) : (
            <span className="text-sm text-muted-foreground">Photo taken</span>
          )}
          <Button type="button" variant="outline" size="sm" onClick={() => onPhoto(null)} disabled={disabled}>
            <RotateCcw />
            Retake
          </Button>
        </div>
      ) : (
        <label
          htmlFor={id}
          className="flex min-h-20 cursor-pointer items-center justify-center gap-2 rounded-2xl border border-dashed border-input bg-card p-4 text-[15px] transition-colors hover:bg-accent"
        >
          <Camera className="size-5" aria-hidden="true" />
          {hint}
        </label>
      )}
      <input
        id={id}
        type="file"
        accept="image/*"
        capture={facing}
        className="sr-only"
        disabled={disabled}
        aria-label={label}
        onChange={async (event) => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (file) onPhoto(await downscaleImage(file))
        }}
      />
    </div>
  )
}

/** Representative pickup with a forwarded QR and no consent code (Track 4). */
export function RepresentativeForm({ preview, busy = false, error, onSubmit, onCancel }: Props) {
  const [input, setInput] = useState<RepresentativeInput>({ name: '', phone: '', icNumber: '' })
  const [face, setFace] = useState<Blob | null>(null)
  const [ic, setIc] = useState<Blob | null>(null)
  const [localError, setLocalError] = useState<string | null>(null)
  const nameId = useId()
  const phoneId = useId()
  const icId = useId()

  const submit = (event: React.FormEvent) => {
    event.preventDefault()
    const invalid = validateRepresentative(input, { face, ic })
    setLocalError(invalid)
    if (!invalid && face && ic) onSubmit(input, { face, ic })
  }

  const shownError = localError ?? error ?? null

  return (
    <form onSubmit={submit} className="space-y-4 rounded-3xl bg-muted p-4 sm:p-5" aria-label="Representative details">
      <div>
        <p className="text-[22px] leading-snug font-semibold">Collecting for {preview.runnerName}</p>
        <p className="text-[15px] text-muted-foreground">BIB #{preview.bibNumber} · forwarded QR, no consent code</p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-2 sm:col-span-2">
          <Label htmlFor={nameId}>Representative&apos;s full name *</Label>
          <Input
            id={nameId}
            value={input.name}
            maxLength={80}
            autoComplete="off"
            disabled={busy}
            onChange={(e) => setInput((prev) => ({ ...prev, name: e.target.value }))}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor={phoneId}>Phone number *</Label>
          <Input
            id={phoneId}
            type="tel"
            inputMode="tel"
            value={input.phone}
            maxLength={20}
            autoComplete="off"
            placeholder="012-345 6789"
            disabled={busy}
            onChange={(e) => setInput((prev) => ({ ...prev, phone: e.target.value }))}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor={icId}>IC / passport number (optional)</Label>
          <Input
            id={icId}
            value={input.icNumber}
            maxLength={20}
            autoComplete="off"
            disabled={busy}
            onChange={(e) => setInput((prev) => ({ ...prev, icNumber: e.target.value }))}
          />
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <PhotoCapture
          label="Representative's face"
          hint="Take a photo of their face"
          facing="user"
          photo={face}
          onPhoto={setFace}
          disabled={busy}
        />
        <PhotoCapture
          label="Front of IC"
          hint="Take a photo of their IC"
          facing="environment"
          photo={ic}
          onPhoto={setIc}
          disabled={busy}
        />
      </div>

      <p className="flex items-start gap-2 text-[13px] text-muted-foreground">
        <ShieldCheck className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        Photos and the IC number are encrypted and deleted automatically 30 days after the event.
      </p>

      {shownError && (
        <p className="rounded-2xl bg-destructive/10 p-3 text-[15px] text-destructive" role="alert">
          {shownError}
        </p>
      )}

      <div className="grid gap-2 sm:grid-cols-2">
        <Button type="submit" size="lg" className="min-h-14" disabled={busy}>
          {busy ? 'Saving…' : 'Check in with representative'}
        </Button>
        <Button type="button" size="lg" variant="outline" className="min-h-14" onClick={onCancel} disabled={busy}>
          Back
        </Button>
      </div>
    </form>
  )
}
