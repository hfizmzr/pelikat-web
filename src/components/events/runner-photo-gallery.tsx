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
      ? 'border-success/30 bg-success/10 text-success'
      : status === 'pending'
        ? 'border-border bg-card text-foreground'
        : 'border-warning/30 bg-warning/10 text-warning'
  return (
    <div className={`flex items-center gap-2 rounded-xl border px-4 py-3 text-[13px] ${tone}`} role="status">
      {(status === 'pending' || status === 'cancelled') && <LoaderCircle className="size-4 animate-spin" />}
      {status === 'paid' && <CheckCircle2 className="size-4" />}
      {status === 'pending' && 'Confirming your payment…'}
      {status === 'paid' && 'Payment received. Your HD photos are unlocked.'}
      {status === 'cancelled' &&
        'This checkout was cancelled or replaced. Checking payment status — if you were charged, your photos will unlock automatically.'}
      {status === 'unknown' && 'We couldn’t find this purchase.'}
      {status === 'timeout' &&
        'Still waiting for the payment to confirm. Refresh in a minute; if you paid, your photos unlock automatically.'}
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
    <div className="rounded-xl border border-border bg-card px-4 py-3 text-[13px]">
      <p className="font-medium text-foreground">
        Unpaid HD purchase {purchase.purchase_number} · {formatRm(Number(purchase.amount))}
      </p>
      <p className="text-muted-foreground">
        {expired ? 'This checkout has expired. Start a new one below.' : left ? `Expires in ${left}` : ' '}
      </p>
      {error && <p className="mt-1 text-destructive">{error}</p>}
      <div className="mt-2 flex gap-2">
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
      <SheetContent side="bottom" className="rounded-t-2xl">
        <SheetHeader>
          <SheetTitle>Get the original photo</SheetTitle>
          <SheetDescription>
            This photo belongs to {photo?.owner_name || 'a third-party photographer'}. Pelikat doesn’t sell it or
            handle payment for it.
          </SheetDescription>
        </SheetHeader>
        <div className="space-y-3 px-4 pb-6">
          {photo?.contact_note && (
            <p className="whitespace-pre-line rounded-lg bg-muted/50 p-3 text-[13px]">{photo.contact_note}</p>
          )}
          {photo?.contact_url && (
            <Button asChild className="w-full">
              <a href={photo.contact_url} target="_blank" rel="noopener noreferrer">
                Contact {photo.owner_name || 'the photographer'} <ExternalLink className="ml-1 size-4" />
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
      <SheetContent side="bottom" className="max-h-[85dvh] overflow-y-auto rounded-t-2xl">
        <SheetHeader>
          <SheetTitle>Unlock HD photos</SheetTitle>
          <SheetDescription>
            Full-resolution originals, without the watermark. Paid with HitPay (FPX, cards, e-wallets).
          </SheetDescription>
        </SheetHeader>
        <div className="space-y-3 px-4 pb-6">
          {pools.length > 1 && pool && (
            <div className="space-y-1.5">
              <p className="text-[12px] text-muted-foreground">
                Your selection has photos from two sellers, sold separately. Unlock one group at a time.
              </p>
              <Select value={pool} onValueChange={(value) => setChosenPool(value as PhotoSeller)}>
                <SelectTrigger aria-label="Seller">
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
            <p className="text-[13px] text-foreground">
              {poolPhotos.length} photo{poolPhotos.length === 1 ? '' : 's'} · {SELLER_LABEL[pool]}
            </p>
          )}

          {options.length === 0 ? (
            <p className="rounded-lg border border-dashed border-border p-4 text-center text-[13px] text-muted-foreground">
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
                    className="flex w-full items-center justify-between gap-3 rounded-xl border border-border bg-card p-3 text-left transition-colors hover:border-primary/60 disabled:opacity-60"
                  >
                    <span className="min-w-0">
                      <span className="flex items-center gap-2 text-[14px] font-medium text-foreground">
                        {option.label}
                        {option.bestValue && (
                          <span className="rounded bg-success/10 px-1.5 py-0.5 text-[10px] font-medium text-success">
                            Best value
                          </span>
                        )}
                      </span>
                      <span className="block text-[12px] text-muted-foreground">{option.detail}</span>
                    </span>
                    <span className="shrink-0 text-[14px] font-medium tabular-nums">
                      {busyKey === option.key ? (
                        <LoaderCircle className="size-4 animate-spin" />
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
            <p className="text-[13px] text-destructive" role="alert">
              {error}
            </p>
          )}
        </div>
      </SheetContent>
    </Sheet>
  )
}

/**
 * The viewer lives in the URL (?photo=3), so the phone's back button closes it
 * instead of leaving the gallery. pushState keeps this client-side: no refetch.
 */
function useViewerInUrl(count: number) {
  const params = useSearchParams()
  const pushed = useRef(false)
  const number = Number(params.get('photo'))
  const openIndex = Number.isInteger(number) && number >= 1 && count > 0 ? Math.min(number, count) - 1 : null

  const url = (photo: number | null) => {
    const next = new URLSearchParams(params)
    if (photo == null) next.delete('photo')
    else next.set('photo', String(photo))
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
      <div className="flex min-h-6 items-center justify-between gap-3 text-[13px] text-muted-foreground">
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
        <Button asChild className="h-11 w-full">
          {/* Route handler redirects to a 60-second signed download. */}
          <a href={`/api/photos/${photo.photo_id}/hd`}>
            <Unlock className="mr-1 size-4" /> Download HD
          </a>
        </Button>
      ) : photo.owner_type === 'third_party' ? (
        <Button
          variant="secondary"
          className="h-auto min-h-11 w-full whitespace-normal py-2 leading-tight"
          onClick={onContact}
          disabled={!photo.contact_url && !photo.contact_note}
        >
          <ExternalLink className="mr-1 size-4 shrink-0" />
          <span className="line-clamp-2">Original from {ownerChip(photo)}</span>
        </Button>
      ) : canBuy ? (
        <Button className="h-11 w-full" onClick={onUnlock}>
          <Lock className="mr-1 size-4" /> Unlock HD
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
}: {
  eventId: string
  bibNumber: string | null
  data: GalleryData
  returnedPurchaseId: string | null
}) {
  const router = useRouter()
  const [selecting, setSelecting] = useState(false)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [sheetOpen, setSheetOpen] = useState(false)
  const [contactPhoto, setContactPhoto] = useState<GalleryPhoto | null>(null)
  const { openIndex, open: openViewer, close: closeViewer } = useViewerInUrl(data.photos.length)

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
        <div className="space-y-1.5 rounded-xl border border-border bg-card px-4 py-3 text-[12px]">
          {strips.map((strip) => (
            <p key={strip.seller} className="text-muted-foreground">
              <span className="font-medium text-foreground">HD · {SELLER_LABEL[strip.seller]}:</span>{' '}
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

      <div className="flex items-center justify-between">
        <span className="px-2 py-0.5 bg-success/10 text-success text-[11px] font-medium rounded border border-success/20">
          BIB {bibNumber ?? '—'} · {data.photos.length} photo{data.photos.length === 1 ? '' : 's'}
        </span>
        {buyable.length > 0 && (
          <Button
            size="sm"
            variant={selecting ? 'secondary' : 'outline'}
            onClick={() => {
              setSelecting((value) => !value)
              setSelectedIds(new Set())
            }}
          >
            {selecting ? 'Done' : 'Select'}
          </Button>
        )}
      </div>

      <ul className="grid grid-cols-2 gap-1.5">
        {data.photos.map((photo, index) => {
          const isSelected = selecting && selectedIds.has(photo.photo_id)
          const selectable = canBuy(photo)
          const position = `${index + 1} of ${data.photos.length}, ${ownerChip(photo)}`
          return (
            <li key={photo.photo_id}>
              <button
                type="button"
                id={`photo-tile-${index}`}
                aria-label={selecting ? `Select photo ${position}` : `View photo ${position}`}
                aria-pressed={selecting ? isSelected : undefined}
                disabled={selecting && !selectable}
                onClick={() => (selecting ? toggle(photo) : openViewer(index))}
                className={`relative block aspect-[4/5] w-full overflow-hidden rounded-xl bg-muted outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:opacity-40 ${
                  isSelected ? 'ring-2 ring-primary' : ''
                }`}
              >
                {photo.url ? (
                  <Image src={photo.url} alt="" fill className="object-cover" sizes="(max-width: 448px) 50vw, 224px" />
                ) : (
                  <span className="absolute inset-0 flex items-center justify-center">
                    <ImageOff className="size-[32px] text-muted-foreground/50" />
                  </span>
                )}
                {selecting && selectable && (
                  <span
                    className={`absolute right-2 top-2 flex size-6 items-center justify-center rounded-full border-2 ${
                      isSelected ? 'border-primary bg-primary text-primary-foreground' : 'border-white bg-black/30'
                    }`}
                  >
                    {isSelected && <Check className="size-4" />}
                  </span>
                )}
              </button>
            </li>
          )
        })}
      </ul>

      {selecting && (
        <div className="sticky bottom-4 z-30 flex items-center justify-between gap-3 rounded-2xl border border-border bg-background/95 p-3 shadow-lg backdrop-blur">
          <span className="text-[13px]">
            {selected.length} selected
          </span>
          <Button size="sm" disabled={selected.length === 0} onClick={() => setSheetOpen(true)}>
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
          onClosed={(index) => document.getElementById(`photo-tile-${index}`)?.focus()}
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
