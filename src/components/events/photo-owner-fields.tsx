'use client'

import { useState } from 'react'
import { AlertCircle } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  CONTACT_NOTE_MAX,
  CONTACT_URL_MAX,
  OWNER_NAME_MAX,
  isPhotoLink,
  printedLink,
  type PhotoOwnerInput,
  type PhotoOwnerType,
} from '@/lib/photos'

const OWNER_LABEL: Record<PhotoOwnerType, string> = {
  organizer: 'My organization (sold through Pelikat)',
  pelikat: 'Pelikat (official photos)',
  third_party: 'A third-party photographer (free, watermarked)',
}

const OWNER_HINT: Record<PhotoOwnerType, string> = {
  organizer:
    'Upload clean photos without a watermark: this is the file runners buy. Until then they see a copy with your organization’s name.',
  pelikat:
    'Upload clean photos without a watermark: this is the file runners buy. Until then they see a copy with “Pelikat”.',
  third_party:
    'Pelikat only keeps a watermarked copy with the photographer’s name. Runners get it free and contact the photographer for the original.',
}

/**
 * The link printed on the photos, with a preview of the printed line. The
 * format is checked when the field loses focus and the error clears as soon as
 * the link is valid, so nobody is corrected while still typing.
 */
function PhotoLinkField({
  label,
  hint,
  placeholder,
  value,
  onChange,
  fallbackUrl,
  emptyPreview,
  disabled,
}: {
  label: string
  hint: string
  placeholder: string
  value: string
  onChange: (next: string) => void
  /** Printed when the field is blank. */
  fallbackUrl?: string | null
  /** Shown when nothing would be printed. */
  emptyPreview: string
  disabled?: boolean
}) {
  const [touched, setTouched] = useState(false)
  const url = value.trim()
  const invalid = url !== '' && !isPhotoLink(url)
  const showError = touched && invalid
  const printed = invalid ? '' : printedLink(url || fallbackUrl || '')

  return (
    <div className="space-y-1.5">
      <Label htmlFor="photo-owner-url">{label}</Label>
      <Input
        id="photo-owner-url"
        type="url"
        inputMode="url"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        value={value}
        maxLength={CONTACT_URL_MAX}
        placeholder={placeholder}
        aria-invalid={showError}
        aria-describedby={`photo-owner-url-hint photo-owner-url-preview${showError ? ' photo-owner-url-error' : ''}`}
        onChange={(e) => onChange(e.target.value)}
        onBlur={() => setTouched(true)}
        disabled={disabled}
      />
      {/* Always mounted, so screen readers announce the error when it appears. */}
      <div aria-live="polite">
        {showError && (
          <p id="photo-owner-url-error" className="flex items-center gap-1 text-xs text-destructive">
            <AlertCircle className="size-3.5 shrink-0" role="img" aria-label="Error" />
            Enter a full link that starts with https://
          </p>
        )}
      </div>
      <p id="photo-owner-url-hint" className="text-xs text-muted-foreground">{hint}</p>
      <p id="photo-owner-url-preview" className="text-xs text-muted-foreground">
        {printed ? (
          <>
            Printed on each photo: <span className="break-all font-medium text-foreground">{printed}</span>
          </>
        ) : (
          !invalid && emptyPreview
        )}
      </p>
    </div>
  )
}

/**
 * Track 5 (FR-77): who owns a batch of uploaded photos. Organizers choose
 * themselves or a third-party photographer; admins choose Pelikat or a
 * third party. The server re-checks the choice (photo_normalize_owner).
 */
export function PhotoOwnerFields({
  choices,
  value,
  onChange,
  eventPageUrl,
  disabled,
}: {
  choices: PhotoOwnerType[]
  value: PhotoOwnerInput
  onChange: (next: PhotoOwnerInput) => void
  /** The event's public page: printed when a batch has no link of its own. */
  eventPageUrl?: string | null
  disabled?: boolean
}) {
  return (
    <div className="space-y-3 rounded-lg border border-border p-4">
      <div className="space-y-1.5">
        <Label htmlFor="photo-owner">Who owns these photos?</Label>
        <Select
          value={value.type}
          // Start clean: a photographer's link must not end up on the organizer's photos.
          onValueChange={(type) => onChange({ type: type as PhotoOwnerType })}
          disabled={disabled}
        >
          <SelectTrigger id="photo-owner" className="w-full sm:w-[360px]">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {choices.map((choice) => (
              <SelectItem key={choice} value={choice}>
                {OWNER_LABEL[choice]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="text-xs text-muted-foreground">{OWNER_HINT[value.type]}</p>
      </div>

      {value.type === 'pelikat' && eventPageUrl && (
        <p className="text-xs text-muted-foreground">
          Printed on each photo:{' '}
          <span className="break-all font-medium text-foreground">{printedLink(eventPageUrl)}</span>
        </p>
      )}

      {value.type === 'organizer' && (
        <PhotoLinkField
          label="Your link (optional)"
          hint="Runners can also tap it under each photo. Leave it blank to print this event’s Pelikat page."
          placeholder="https://www.instagram.com/yourclub"
          value={value.contactUrl ?? ''}
          onChange={(contactUrl) => onChange({ ...value, contactUrl })}
          fallbackUrl={eventPageUrl}
          emptyPreview="No link will be printed."
          disabled={disabled}
        />
      )}

      {value.type === 'third_party' && (
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="photo-owner-name">Photographer name</Label>
            <Input
              id="photo-owner-name"
              value={value.name ?? ''}
              maxLength={OWNER_NAME_MAX}
              placeholder="e.g. Snap Studio"
              onChange={(e) => onChange({ ...value, name: e.target.value })}
              disabled={disabled}
            />
            <p className="text-xs text-muted-foreground">Printed on the watermark.</p>
          </div>
          <PhotoLinkField
            label="Contact link"
            hint="Check it before uploading: it can’t be changed on the photos later."
            placeholder="https://wa.me/60123456789"
            value={value.contactUrl ?? ''}
            onChange={(contactUrl) => onChange({ ...value, contactUrl })}
            emptyPreview="No link will be printed, only the photographer’s name."
            disabled={disabled}
          />
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="photo-owner-note">How runners get the original</Label>
            <Textarea
              id="photo-owner-note"
              value={value.contactNote ?? ''}
              maxLength={CONTACT_NOTE_MAX}
              rows={2}
              placeholder="e.g. WhatsApp your bib number and photo to order the full-resolution file."
              onChange={(e) => onChange({ ...value, contactNote: e.target.value })}
              disabled={disabled}
            />
            <p className="text-xs text-muted-foreground">
              Add a link, instructions, or both. The original upload is deleted once the watermarked copy is made.
            </p>
          </div>
        </div>
      )}
    </div>
  )
}
