'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Plus, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { savePhotoPricing } from '@/components/events/photo-actions'
import {
  BUNDLE_COUNT_MAX,
  BUNDLE_COUNT_MIN,
  MAX_ACTIVE_BUNDLES,
  formatRm,
  organizerNet,
  validatePricingDraft,
  type PhotoSeller,
  type PricingDraft,
} from '@/lib/photos'

export type PhotoPricingInitial = {
  singlePrice: number | null
  bundles: { id: string; name: string; photo_count: number | null; price: number }[]
}

const ALL = 'all'
const COUNT_CHOICES = [2, 3, 5, 10, 15, 20, 30, 50].filter(
  (n) => n >= BUNDLE_COUNT_MIN && n <= BUNDLE_COUNT_MAX
)

function toDraft(initial: PhotoPricingInitial): PricingDraft {
  return {
    singleEnabled: initial.singlePrice != null,
    singlePrice: initial.singlePrice != null ? String(initial.singlePrice) : '10',
    bundles: initial.bundles.map((b) => ({
      id: b.id,
      name: b.name,
      count: b.photo_count == null ? '' : String(b.photo_count),
      price: String(b.price),
      active: true,
    })),
  }
}

/**
 * Track 5 (FR-78): HD prices for one pool — the organizer's photos
 * (organizer page) or Pelikat's own (admin page). Removing a bundle
 * deactivates it; purchases already made keep their snapshot.
 */
export function PhotoPricingPanel({
  eventId,
  seller,
  initial,
  feePct,
  loadError,
}: {
  eventId: string
  seller: PhotoSeller
  initial: PhotoPricingInitial
  /** Pelikat's percentage of organizer sales; ignored for the Pelikat pool */
  feePct: number
  loadError?: string | null
}) {
  const router = useRouter()
  const [hydrated, setHydrated] = useState(!loadError)
  const [draft, setDraft] = useState<PricingDraft>(() => toDraft(initial))
  const [error, setError] = useState<string | null>(null)
  const [isSaving, startSaving] = useTransition()

  if (!hydrated && !loadError) {
    setHydrated(true)
    setDraft(toDraft(initial))
  }

  const update = (next: Partial<PricingDraft>) => {
    setDraft((current) => ({ ...current, ...next }))
    setError(null)
  }
  const updateBundle = (index: number, next: Partial<PricingDraft['bundles'][number]>) => {
    update({ bundles: draft.bundles.map((b, i) => (i === index ? { ...b, ...next } : b)) })
  }

  const usedCounts = new Set(draft.bundles.map((b) => b.count || ALL))
  const nextCount = [...COUNT_CHOICES.map(String), ''].find((c) => !usedCounts.has(c || ALL)) ?? '5'

  const save = () => {
    const checked = validatePricingDraft(draft)
    if (!checked.ok) {
      setError(checked.error)
      return
    }
    startSaving(async () => {
      const result = await savePhotoPricing(eventId, seller, checked.payload)
      if (!result.ok) {
        setError(result.error)
        return
      }
      toast.success('HD photo prices saved')
      router.refresh()
    })
  }

  const singlePrice = Number(draft.singlePrice)
  const examplePrice = draft.singleEnabled && singlePrice > 0 ? singlePrice : 10
  const forSale = draft.singleEnabled || draft.bundles.length > 0

  return (
    <div className="@container space-y-6">
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-4">
          <div>
            <Label htmlFor={`single-${seller}`} className="font-semibold">Sell single photos</Label>
            <p className="mt-1 text-[13px] text-muted-foreground">Runners pick photos and pay per photo (up to 20 at once).</p>
          </div>
          <Switch
            id={`single-${seller}`}
            checked={draft.singleEnabled}
            onCheckedChange={(checked) => update({ singleEnabled: checked })}
          />
        </div>
        {draft.singleEnabled && (
          <div className="flex items-center gap-1.5">
            <span className="text-sm text-muted-foreground">RM</span>
            <Input
              aria-label="Single photo price (RM)"
              inputMode="decimal"
              className="w-28"
              value={draft.singlePrice}
              onChange={(e) => update({ singlePrice: e.target.value })}
            />
            <span className="text-sm text-muted-foreground">per photo</span>
          </div>
        )}
      </div>

      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 flex-1 basis-52">
            <p className="text-sm font-semibold">Bundles</p>
            <p className="mt-1 text-[13px] text-muted-foreground">
              A pack of N photos (unused photos stay as credits) or every photo of the runner, including ones matched later.
            </p>
          </div>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={draft.bundles.length >= MAX_ACTIVE_BUNDLES}
            onClick={() =>
              update({
                bundles: [
                  ...draft.bundles,
                  {
                    name: nextCount ? `${nextCount} photos` : 'All my photos',
                    count: nextCount,
                    price: '',
                    active: true,
                  },
                ],
              })
            }
          >
            <Plus aria-hidden="true" /> Add bundle
          </Button>
        </div>

        {draft.bundles.length === 0 ? (
          <p className="rounded-2xl bg-muted px-4 py-5 text-center text-sm text-muted-foreground">
            No bundles.
          </p>
        ) : (
          <ul className="space-y-2">
            {draft.bundles.map((bundle, index) => (
              <li
                key={bundle.id ?? `new-${index}`}
                className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 rounded-2xl bg-muted p-3 @xl:grid-cols-[minmax(0,1fr)_170px_130px_auto]"
              >
                <Input
                  aria-label="Bundle name"
                  className="bg-card"
                  maxLength={40}
                  value={bundle.name}
                  onChange={(e) => updateBundle(index, { name: e.target.value })}
                />
                {/* Narrow: name and remove on the first line, amount and price on the second. */}
                <div className="order-last col-span-2 grid grid-cols-2 gap-2 @xl:order-none @xl:grid-cols-subgrid">
                  <Select
                    value={bundle.count || ALL}
                    onValueChange={(value) => updateBundle(index, { count: value === ALL ? '' : value })}
                  >
                    <SelectTrigger aria-label="Photos in bundle" className="w-full bg-card">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {COUNT_CHOICES.map((n) => (
                        <SelectItem key={n} value={String(n)}>
                          {n} photos
                        </SelectItem>
                      ))}
                      <SelectItem value={ALL}>All my photos</SelectItem>
                    </SelectContent>
                  </Select>
                  <div className="flex items-center gap-1.5">
                    <span className="text-sm text-muted-foreground">RM</span>
                    <Input
                      aria-label="Bundle price (RM)"
                      inputMode="decimal"
                      className="bg-card"
                      value={bundle.price}
                      onChange={(e) => updateBundle(index, { price: e.target.value })}
                    />
                  </div>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={`Remove ${bundle.name || 'bundle'}`}
                  onClick={() => update({ bundles: draft.bundles.filter((_, i) => i !== index) })}
                >
                  <Trash2 aria-hidden="true" />
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="rounded-2xl bg-muted p-4 text-sm">
        {seller === 'organizer' ? (
          <p className="text-muted-foreground">
            Pelikat fee: <span className="font-medium text-foreground">{feePct}%</span> (set by Pelikat). You
            receive {formatRm(organizerNet(examplePrice, feePct))} of a {formatRm(examplePrice)} sale. Paid out
            7 days after each sale once the event is over.
          </p>
        ) : (
          <p className="text-muted-foreground">Pelikat photo sales are Pelikat revenue; the organizer gets no share.</p>
        )}
        {!forSale && (
          <p className="mt-2 text-muted-foreground">
            Nothing is for sale: runners can still download the watermarked photos for free.
          </p>
        )}
      </div>

      {(loadError || error) && (
        <p className="text-sm text-destructive" role="alert">
          {loadError ? `Could not load current prices (${loadError}). Refresh before saving.` : error}
        </p>
      )}
      <div className="flex justify-end">
        <Button type="button" className="w-full @xl:w-auto" onClick={save} disabled={isSaving || Boolean(loadError)}>
          {isSaving ? 'Saving…' : 'Save prices'}
        </Button>
      </div>
    </div>
  )
}
