'use client'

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
    'Runners see a watermarked copy with your organization’s name and can buy the full-resolution photo.',
  pelikat:
    'Runners see a watermarked copy with “Pelikat” and can buy the full-resolution photo from Pelikat.',
  third_party:
    'Pelikat only keeps a watermarked copy with the photographer’s name. Runners get it free and contact the photographer for the original.',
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
  disabled,
}: {
  choices: PhotoOwnerType[]
  value: PhotoOwnerInput
  onChange: (next: PhotoOwnerInput) => void
  disabled?: boolean
}) {
  return (
    <div className="space-y-3 rounded-lg border border-border p-4">
      <div className="space-y-1.5">
        <Label htmlFor="photo-owner">Who owns these photos?</Label>
        <Select
          value={value.type}
          onValueChange={(type) => onChange({ ...value, type: type as PhotoOwnerType })}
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
          <div className="space-y-1.5">
            <Label htmlFor="photo-owner-url">Contact link</Label>
            <Input
              id="photo-owner-url"
              type="url"
              inputMode="url"
              value={value.contactUrl ?? ''}
              maxLength={CONTACT_URL_MAX}
              placeholder="https://wa.me/60123456789"
              onChange={(e) => onChange({ ...value, contactUrl: e.target.value })}
              disabled={disabled}
            />
          </div>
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
