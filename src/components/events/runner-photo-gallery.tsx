'use client'

import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from 'react'
import Image from 'next/image'
import { useRouter, useSearchParams } from 'next/navigation'
import {
  Check,
  CheckCircle2,
  ExternalLink,
  ImageOff,
  LoaderCircle,
  Lock,
  Sparkles,
  Unlock,
  UserRound,
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { RunnerPhotoActions } from '@/components/events/runner-photo-actions'
import { RunnerPhotoViewer } from '@/components/events/runner-photo-viewer'
import {
  cancelPhotoPurchase,
  createPhotoCheckout,
  getPhotoPurchaseStatus,
  redeemPhotoCredits,
  resumePhotoCheckout,
  type PhotoPurchaseStatus,
} from '@/components/events/photo-actions'
import {
  SELLER_LABEL,
  formatRm,
  sellerForOwner,
  unlockOptions,
  type PhotoBundle,
  type PhotoCredit,
  type PhotoOwnerType,
  type PhotoSeller,
  type UnlockOption,
} from '@/lib/photos'

export type GalleryPhoto = {
  photo_id: string
  tag_id: string
  bib_number: string | null
  confidence: number | null
  owner_type: PhotoOwnerType
  owner_name: string | null
  contact_url: string | null
  contact_note: string | null
  unlocked: boolean
  url: string | null
}

export type GalleryPendingPurchase = {
  id: string
  purchase_number: string
  seller: PhotoSeller
  amount: number
  expires_at: string
}

export type GalleryData = {
  photos: GalleryPhoto[]
  pricing: Partial<Record<PhotoSeller, number | null>>
  bundles: PhotoBundle[]
  credits: PhotoCredit[]
  all_packs: PhotoSeller[]
  pending_purchase?: GalleryPendingPurchase | null
  pending_purchases?: GalleryPendingPurchase[]
}

function priceSummary(seller: PhotoSeller, data: GalleryData): string | null {
  const parts: string[] = []
  const single = data.pricing[seller]
  if (single != null) parts.push(`${formatRm(Number(single))} each`)
  for (const bundle of data.bundles.filter((b) => b.seller === seller)) {
    parts.push(
      bundle.photo_count == null
        ? `all for ${formatRm(Number(bundle.price))}`
        : `${bundle.photo_count} for ${formatRm(Number(bundle.price))}`
    )
  }
  return parts.length > 0 ? parts.join(' · ') : null
}

function forSale(seller: PhotoSeller, data: GalleryData): boolean {
  return data.pricing[seller] != null || data.bundles.some((b) => b.seller === seller)
}

function ownerChip(photo: GalleryPhoto): string {
  if (photo.owner_type === 'pelikat') return 'Pelikat'
  return photo.owner_name || (photo.owner_type === 'third_party' ? 'Photographer' : 'Organizer')
}

/** Minutes:seconds left; the clock only ticks inside an effect. */
function useCountdown(expiresAt: string | null): string | null {
  const [now, setNow] = useState<number | null>(null)
  useEffect(() => {
    if (!expiresAt) return
    const tick = () => setNow(Date.now())
    tick()
    const timer = window.setInterval(tick, 1000)
    return () => window.clearInterval(timer)
  }, [expiresAt])
  if (!expiresAt || now == null) return null
  const left = Math.max(0, Math.floor((new Date(expiresAt).getTime() - now) / 1000))
  return `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`
}

/**
 * After HitPay sends the runner back (?purchase=<id>): poll until the
 * purchase is paid (or gives up after ~2 minutes), then refresh.
 */
function PurchaseReturnBanner({ purchaseId, onDone }: { purchaseId: string; onDone: () => void }) {
  const [status, setStatus] = useState<PhotoPurchaseStatus | 'timeout'>('pending')

  useEffect(() => {
    let cancelled = false
    let attempts = 0
    let timer: number | undefined
    const poll = async () => {
      attempts += 1
      const next = await getPhotoPurchaseStatus(purchaseId).catch(() => 'pending' as const)
      if (cancelled) return
      if (next === 'paid' || next === 'unknown') {
        setStatus(next)
        if (next === 'paid') onDone()
        return
      }
      setStatus(next)
      if (attempts >= 40) {
        setStatus('timeout')
        return
      }
      timer = window.setTimeout(poll, 3000)
    }
    poll()
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [purchaseId, onDone])

  const tone =
    status === 'paid'
      ? 'bg-success/12 text-success'
      : status === 'pending'
        ? 'bg-card text-card-foreground'
        : 'bg-attention text-attention-foreground'
  return (
    <div className={`flex items-center gap-3 rounded-2xl p-4 text-sm ${tone}`} role="status">
      {(status === 'pending' || status === 'cancelled') && (
        <LoaderCircle aria-hidden="true" className="size-5 shrink-0 animate-spin" />
      )}
      {status === 'paid' && <CheckCircle2 aria-hidden="true" className="size-5 shrink-0" />}
      <p>
        {status === 'pending' && 'Confirming your payment…'}
        {status === 'paid' && 'Payment received. Your HD photos are unlocked.'}
        {status === 'cancelled' &&
          'This checkout was cancelled or replaced. Checking payment status — if you were charged, your photos will unlock automatically.'}
        {status === 'unknown' && 'We couldn’t find this purchase.'}
        {status === 'timeout' &&
          'Still waiting for the payment to confirm. Refresh in a minute; if you paid, your photos unlock automatically.'}
      </p>
    </div>
  )
}

function PendingPurchaseBanner({ purchase, eventId }: { purchase: GalleryPendingPurchase; eventId: string }) {
  const router = useRouter()
  const left = useCountdown(purchase.expires_at)
  const [error, setError] = useState<string | null>(null)
  const [isPending, startTransition] = useTransition()
  const expired = left === '0:00'

  const pay = () =>
    startTransition(async () => {
      const result = await resumePhotoCheckout(purchase.id)
      if (result.ok) window.location.href = result.data.checkoutUrl
      else setError(result.error)
    })
  const cancel = () =>
    startTransition(async () => {
      const result = await cancelPhotoPurchase(purchase.id, eventId)
      if (result.ok) router.refresh()
      else setError(result.error)
    })

  return (
    <div className="rounded-3xl bg-card p-5 text-card-foreground">
      <p className="font-semibold">
        Unpaid HD purchase {purchase.purchase_number} · {formatRm(Number(purchase.amount))}
      </p>
      <p className="mt-0.5 text-sm text-muted-foreground tabular-nums">
        {expired ? 'This checkout has expired. Start a new one below.' : left ? `Expires in ${left}` : ' '}
      </p>
      {error && <p role="alert" className="mt-1 text-sm text-destructive">{error}</p>}
      <div className="mt-3 flex gap-2">
        {!expired && (
          <Button size="sm" onClick={pay} disabled={isPending}>
            Pay now
          </Button>
        )}
        <Button size="sm" variant="outline" onClick={cancel} disabled={isPending}>
          {expired ? 'Dismiss' : 'Cancel'}
        </Button>
      </div>
    </div>
  )
}

function ThirdPartySheet({ photo, onClose }: { photo: GalleryPhoto | null; onClose: () => void }) {
  return (
    <Sheet open={Boolean(photo)} onOpenChange={(open) => !open && onClose()}>
      <SheetContent side="bottom" className="mx-auto max-w-md">
        <SheetHeader className="px-5 pt-5 pb-0 pr-14">
          <SheetTitle className="text-lg leading-tight font-semibold">Get the original photo</SheetTitle>
          <SheetDescription>
            This photo belongs to {photo?.owner_name || 'a third-party photographer'}. Pelikat doesn’t sell it or
            handle payment for it.
          </SheetDescription>
        </SheetHeader>
        <div className="space-y-3 px-5 pb-6">
          {photo?.contact_note && (
            <p className="whitespace-pre-line rounded-2xl bg-muted p-4 text-sm wrap-break-word">{photo.contact_note}</p>
          )}
          {photo?.contact_url && (
            <Button asChild size="lg" className="h-auto min-h-12 w-full py-2 whitespace-normal">
              <a href={photo.contact_url} target="_blank" rel="noopener noreferrer">
                Contact {photo.owner_name || 'the photographer'} <ExternalLink aria-hidden="true" />
              </a>
            </Button>
          )}
        </div>
      </SheetContent>
    </Sheet>
  )
}

function UnlockSheet({
  open,
  onOpenChange,
  eventId,
  data,
  selected,
  onUnlocked,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  eventId: string
  data: GalleryData
  selected: GalleryPhoto[]
  onUnlocked: () => void
}) {
  const pools = useMemo(() => {
    const out: PhotoSeller[] = []
    for (const photo of selected) {
      const seller = sellerForOwner(photo.owner_type)
      if (seller && !out.includes(seller)) out.push(seller)
    }
    return out
  }, [selected])
  const [chosenPool, setChosenPool] = useState<PhotoSeller | null>(null)
  const pool = chosenPool && pools.includes(chosenPool) ? chosenPool : pools[0] ?? null
  const poolPhotos = selected.filter((photo) => sellerForOwner(photo.owner_type) === pool)
  const [error, setError] = useState<string | null>(null)
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [isPending, startTransition] = useTransition()

  const options: UnlockOption[] = pool
    ? unlockOptions({
        count: poolPhotos.length,
        seller: pool,
        singlePrice: data.pricing[pool] != null ? Number(data.pricing[pool]) : null,
        bundles: data.bundles.map((b) => ({ ...b, price: Number(b.price) })),
        credits: data.credits,
      })
    : []

  const choose = (option: UnlockOption) => {
    if (!pool) return
    setError(null)
    setBusyKey(option.key)
    const ids = poolPhotos.map((photo) => photo.photo_id)
    startTransition(async () => {
      if (option.kind === 'credits') {
        const result = await redeemPhotoCredits(option.purchaseId, eventId, ids)
        setBusyKey(null)
        if (!result.ok) return setError(result.error)
        onUnlocked()
        return
      }
      const result = await createPhotoCheckout({
        eventId,
        seller: pool,
        bundleId: option.bundleId,
        // The all-pack covers every photo; bundles and singles unlock the
        // selection now and keep the rest as credits.
        photoIds: option.kind === 'all' ? [] : ids,
      })
      if (!result.ok) {
        setBusyKey(null)
        setError(result.error)
        return
      }
      window.location.href = result.data.checkoutUrl
    })
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="bottom" className="mx-auto max-h-[85dvh] max-w-md overflow-y-auto">
        <SheetHeader className="px-5 pt-5 pb-0 pr-14">
          <SheetTitle className="text-lg leading-tight font-semibold">Unlock HD photos</SheetTitle>
          <SheetDescription>
            Full-resolution originals, without the watermark. Paid with HitPay (FPX, cards, e-wallets).
          </SheetDescription>
        </SheetHeader>
        <div className="space-y-3 px-5 pb-6">
          {pools.length > 1 && pool && (
            <div className="space-y-1.5">
              <p className="text-sm text-muted-foreground">
                Your selection has photos from two sellers, sold separately. Unlock one group at a time.
              </p>
              <Select value={pool} onValueChange={(value) => setChosenPool(value as PhotoSeller)}>
                <SelectTrigger aria-label="Seller" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {pools.map((seller) => (
                    <SelectItem key={seller} value={seller}>
                      {SELLER_LABEL[seller]} ({selected.filter((p) => sellerForOwner(p.owner_type) === seller).length})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          {pool && (
            <p className="text-sm font-medium">
              {poolPhotos.length} photo{poolPhotos.length === 1 ? '' : 's'} · {SELLER_LABEL[pool]}
            </p>
          )}

          {options.length === 0 ? (
            <p className="rounded-2xl bg-muted p-5 text-center text-sm text-muted-foreground">
              No option fits this selection. Pick fewer photos.
            </p>
          ) : (
            <ul className="space-y-2">
              {options.map((option) => (
                <li key={option.key}>
                  <button
                    type="button"
                    disabled={isPending}
                    onClick={() => choose(option)}
                    className="flex min-h-16 w-full items-center justify-between gap-3 rounded-2xl bg-muted px-4 py-3 text-left outline-none transition-colors hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-60"
                  >
                    <span className="min-w-0">
                      <span className="flex flex-wrap items-center gap-x-2 gap-y-1 font-semibold">
                        {option.label}
                        {option.bestValue && (
                          <Badge variant="success">Best value</Badge>
                        )}
                      </span>
                      <span className="block text-[13px] text-muted-foreground">{option.detail}</span>
                    </span>
                    <span className="shrink-0 font-semibold tabular-nums">
                      {busyKey === option.key ? (
                        <LoaderCircle aria-hidden="true" className="size-5 animate-spin" />
                      ) : option.kind === 'credits' ? (
                        'Free'
                      ) : (
                        formatRm(option.price)
                      )}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {error && (
            <p className="text-sm text-destructive" role="alert">
              {error}
            </p>
          )}
        </div>
      </SheetContent>
    </Sheet>
  )
}

/**
 * The viewer lives in the URL (?photo=3&photoEvent=<id>), so the phone's back
 * button closes it instead of leaving the gallery. pushState keeps this
 * client-side: no refetch. Scoping by photoEvent prevents multiple galleries
 * in the All events hub from opening together.
 */
function useViewerInUrl(eventId: string, count: number, scopeViewerToEvent: boolean) {
  const params = useSearchParams()
  const pushed = useRef(false)
  const photoEvent = params.get('photoEvent')
  const number = Number(params.get('photo'))
  const matchesEvent = scopeViewerToEvent
    ? photoEvent === eventId
    : photoEvent === null || photoEvent === eventId
  const openIndex =
    matchesEvent && Number.isInteger(number) && number >= 1 && count > 0
      ? Math.min(number, count) - 1
      : null

  const url = (photo: number | null) => {
    const next = new URLSearchParams(params)
    if (photo == null) {
      next.delete('photo')
      next.delete('photoEvent')
    } else {
      next.set('photo', String(photo))
      if (scopeViewerToEvent) next.set('photoEvent', eventId)
      else next.delete('photoEvent')
    }
    const query = next.toString()
    return query ? `?${query}` : window.location.pathname
  }
  const open = (index: number) => {
    window.history.pushState(null, '', url(index + 1))
    pushed.current = true
  }
  const close = () => {
    if (pushed.current) window.history.back()
    else window.history.replaceState(null, '', url(null))
    pushed.current = false
  }
  return { openIndex, open, close }
}

/** The buttons under a photo in the viewer. */
function ViewerActions({
  photo,
  eventId,
  bibNumber,
  canBuy,
  onUnlock,
  onContact,
}: {
  photo: GalleryPhoto
  eventId: string
  bibNumber: string | null
  canBuy: boolean
  onUnlock: () => void
  onContact: () => void
}) {
  return (
    <>
      <div className="flex min-h-6 items-center justify-between gap-3 text-sm text-muted-foreground">
        <span className="flex min-w-0 items-center gap-1.5">
          {photo.owner_type === 'pelikat' ? (
            <Sparkles aria-hidden className="size-3.5 shrink-0" />
          ) : (
            <UserRound aria-hidden className="size-3.5 shrink-0" />
          )}
          <span className="truncate">{ownerChip(photo)}</span>
        </span>
        {photo.owner_type === 'organizer' && photo.contact_url && (
          <a
            href={photo.contact_url}
            target="_blank"
            rel="noopener noreferrer"
            className="flex min-h-6 min-w-0 items-center gap-1 underline underline-offset-2 hover:text-foreground"
          >
            <span className="truncate">Visit {ownerChip(photo)}</span>
            <ExternalLink aria-hidden className="size-3.5 shrink-0" />
            <span className="sr-only">(opens in a new tab)</span>
          </a>
        )}
      </div>

      {photo.unlocked ? (
        <Button asChild size="lg" className="w-full">
          {/* Route handler redirects to a 60-second signed download. */}
          <a href={`/api/photos/${photo.photo_id}/hd`}>
            <Unlock aria-hidden="true" /> Download HD
          </a>
        </Button>
      ) : photo.owner_type === 'third_party' ? (
        <Button
          variant="secondary"
          size="lg"
          className="h-auto min-h-12 w-full whitespace-normal py-2 leading-tight"
          onClick={onContact}
          disabled={!photo.contact_url && !photo.contact_note}
        >
          <ExternalLink aria-hidden="true" />
          <span className="line-clamp-2">Original from {ownerChip(photo)}</span>
        </Button>
      ) : canBuy ? (
        <Button size="lg" className="w-full" onClick={onUnlock}>
          <Lock aria-hidden="true" /> Unlock HD
        </Button>
      ) : null}

      <RunnerPhotoActions
        imageUrl={photo.url}
        fileName={`pelikat-${photo.bib_number ?? bibNumber ?? 'photo'}-${photo.photo_id.slice(0, 8)}.jpg`}
        eventId={eventId}
        photoTagId={photo.tag_id}
      />
    </>
  )
}

/**
 * Track 5 runner gallery (FR-76/78/79). The grid shows only the photos; a tap
 * opens the viewer, which holds everything a runner can do with one: the free
 * watermarked download, HD unlock per pool (organizer / Pelikat), third-party
 * contact, and the organizer's own link (migration 104).
 */
export function RunnerPhotoGallery({
  eventId,
  bibNumber,
  data,
  returnedPurchaseId,
  scopeViewerToEvent = false,
}: {
  eventId: string
  bibNumber: string | null
  data: GalleryData
  returnedPurchaseId: string | null
  scopeViewerToEvent?: boolean
}) {
  const router = useRouter()
  const [selecting, setSelecting] = useState(false)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [sheetOpen, setSheetOpen] = useState(false)
  const [contactPhoto, setContactPhoto] = useState<GalleryPhoto | null>(null)
  const { openIndex, open: openViewer, close: closeViewer } = useViewerInUrl(
    eventId,
    data.photos.length,
    scopeViewerToEvent
  )

  const canBuy = (photo: GalleryPhoto) => {
    const seller = sellerForOwner(photo.owner_type)
    if (!seller || photo.unlocked) return false
    const hasCredit = data.credits.some((c) => c.seller === seller && c.remaining > 0)
    return forSale(seller, data) || hasCredit
  }
  const buyable = data.photos.filter(canBuy)
  const selected = data.photos.filter((photo) => selectedIds.has(photo.photo_id))

  const toggle = (photo: GalleryPhoto) => {
    if (!canBuy(photo)) return
    setSelectedIds((current) => {
      const next = new Set(current)
      if (next.has(photo.photo_id)) next.delete(photo.photo_id)
      else next.add(photo.photo_id)
      return next
    })
  }
  const unlockOne = (photo: GalleryPhoto) => {
    setSelectedIds(new Set([photo.photo_id]))
    setSheetOpen(true)
  }
  const refreshAfterUnlock = () => {
    setSheetOpen(false)
    setSelecting(false)
    setSelectedIds(new Set())
    router.refresh()
  }
  // Stable identity for the return banner's effect.
  const onPaid = useCallback(() => router.refresh(), [router])

  const strips = (['organizer', 'pelikat'] as const)
    .map((seller) => ({
      seller,
      prices: priceSummary(seller, data),
      allPack: data.all_packs.includes(seller),
      hasPhotos: data.photos.some((photo) => sellerForOwner(photo.owner_type) === seller),
    }))
    .filter((strip) => strip.hasPhotos && (strip.prices || strip.allPack))

  const pendingPurchases = (
    data.pending_purchases && data.pending_purchases.length > 0
      ? data.pending_purchases
      : data.pending_purchase
        ? [data.pending_purchase]
        : []
  ).filter((p) => p.id !== returnedPurchaseId)

  return (
    <div className="flex flex-col gap-4">
      {returnedPurchaseId && <PurchaseReturnBanner purchaseId={returnedPurchaseId} onDone={onPaid} />}
      {pendingPurchases.map((purchase) => (
        <PendingPurchaseBanner key={purchase.id} purchase={purchase} eventId={eventId} />
      ))}

      {(strips.length > 0 || data.credits.length > 0) && (
        <div className="space-y-2 rounded-3xl bg-card p-5 text-sm">
          {strips.map((strip) => (
            <p key={strip.seller} className="text-muted-foreground">
              <span className="font-semibold text-foreground">HD · {SELLER_LABEL[strip.seller]}:</span>{' '}
              {strip.allPack ? 'all unlocked with your pack' : strip.prices}
            </p>
          ))}
          {data.credits.map((credit) => (
            <p key={credit.purchase_id} className="text-success">
              {credit.remaining} credit{credit.remaining === 1 ? '' : 's'} left · {credit.name} (
              {SELLER_LABEL[credit.seller]}). Select photos to use them.
            </p>
          ))}
        </div>
      )}

      <div className="flex min-h-10 items-center justify-between gap-3">
        <p className="min-w-0 font-semibold wrap-break-word">
          BIB {bibNumber ?? '—'} · {data.photos.length} photo{data.photos.length === 1 ? '' : 's'}
        </p>
        {buyable.length > 0 && (
          <Button
            size="sm"
            variant={selecting ? 'default' : 'secondary'}
            onClick={() => {
              setSelecting((value) => !value)
              setSelectedIds(new Set())
            }}
          >
            {selecting ? 'Done' : 'Select'}
          </Button>
        )}
      </div>

      {selecting && buyable.length < data.photos.length && (
        <p className="text-sm text-muted-foreground">
          Pick the photos to unlock in HD. Faded photos are already unlocked or not sold on Pelikat.
        </p>
      )}

      <ul className="grid grid-cols-2 gap-2">
        {data.photos.map((photo, index) => {
          const isSelected = selecting && selectedIds.has(photo.photo_id)
          const selectable = canBuy(photo)
          const position = `${index + 1} of ${data.photos.length}, ${ownerChip(photo)}`
          return (
            <li key={photo.photo_id}>
              <button
                type="button"
                id={`photo-tile-${eventId}-${index}`}
                aria-label={selecting ? `Select photo ${position}` : `View photo ${position}`}
                aria-pressed={selecting ? isSelected : undefined}
                disabled={selecting && !selectable}
                onClick={() => (selecting ? toggle(photo) : openViewer(index))}
                className={`relative block aspect-[4/5] w-full overflow-hidden rounded-2xl bg-card outline-none focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:opacity-40 ${
                  isSelected ? 'ring-[3px] ring-primary' : ''
                }`}
              >
                {photo.url ? (
                  <Image src={photo.url} alt="" fill className="object-cover" sizes="(max-width: 448px) 50vw, 224px" />
                ) : (
                  <span className="absolute inset-0 flex items-center justify-center">
                    <ImageOff aria-hidden="true" className="size-8 text-muted-foreground" />
                  </span>
                )}
                {selecting && selectable && (
                  <span
                    className={`absolute top-2.5 right-2.5 flex size-7 items-center justify-center rounded-full border-2 ${
                      isSelected ? 'border-primary bg-primary text-primary-foreground' : 'border-white bg-black/30'
                    }`}
                  >
                    {isSelected && <Check aria-hidden="true" className="size-4" strokeWidth={3} />}
                  </span>
                )}
              </button>
            </li>
          )
        })}
      </ul>

      {selecting && (
        // bottom-0 sits just above the menu: the layout's bottom padding counts towards sticky.
        <div className="sticky bottom-0 z-30 flex items-center justify-between gap-3 rounded-full bg-secondary py-2 pr-2 pl-5 text-secondary-foreground shadow-lg">
          <span role="status" className="font-medium">
            {selected.length} selected
          </span>
          <Button disabled={selected.length === 0} onClick={() => setSheetOpen(true)}>
            Unlock HD
          </Button>
        </div>
      )}

      {openIndex != null && !selecting && (
        <RunnerPhotoViewer
          photos={data.photos}
          initialIndex={openIndex}
          alt={`Race photo for BIB ${bibNumber ?? ''}`}
          onClose={closeViewer}
          onClosed={(index) => document.getElementById(`photo-tile-${eventId}-${index}`)?.focus()}
        >
          {(photo) => (
            <ViewerActions
              photo={photo}
              eventId={eventId}
              bibNumber={bibNumber}
              canBuy={canBuy(photo)}
              onUnlock={() => unlockOne(photo)}
              onContact={() => setContactPhoto(photo)}
            />
          )}
        </RunnerPhotoViewer>
      )}

      <UnlockSheet
        open={sheetOpen}
        onOpenChange={setSheetOpen}
        eventId={eventId}
        data={data}
        selected={selected}
        onUnlocked={refreshAfterUnlock}
      />
      <ThirdPartySheet photo={contactPhoto} onClose={() => setContactPhoto(null)} />
    </div>
  )
}
