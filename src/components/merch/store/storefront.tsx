'use client'

import { ChevronRight, Clock, MapPin, Minus, Plus, Shirt, ShoppingCart, Store, Truck, X } from "lucide-react"
import { useState } from 'react'
import Link from 'next/link'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import * as Dialog from '@radix-ui/react-dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import {
  MERCH_FULFILLMENT_MODE_LABEL,
  MERCH_MAX_QTY_PER_ITEM,
  formatMerchDeadline,
  formatRM,
  isMerchDeadlinePassed,
  stockLevel,
  variantLabel,
  type MerchVariant,
} from '@/lib/merch'
import { EmptyState } from '@/components/app/empty-state'
import { Button } from '@/components/ui/button'
import { StatusTag } from '@/components/ui/status-tag'
import { cn } from '@/lib/utils'
import { useMerchCart } from './use-merch-cart'
import { ProductThumb } from './store-ui'
import type { MarketplaceData, MarketplaceFilters, StoreProduct } from './queries'

function productStock(product: StoreProduct) {
  return product.merch_variants.reduce((sum, v) => sum + v.stock, 0)
}

const CLOSING_SOON_MS = 48 * 60 * 60 * 1000

function DeadlineLabel({ deadline }: { deadline: string }) {
  // Read the clock once per mount: the label is a hint, not a live countdown
  const [now] = useState(() => Date.now())
  const remaining = new Date(deadline).getTime() - now
  const soon = remaining > 0 && remaining < CLOSING_SOON_MS
  const text = soon
    ? `Closes in ${Math.max(1, Math.round(remaining / (60 * 60 * 1000)))}h`
    : `Order by ${formatMerchDeadline(deadline)}`
  return (
    <span
      suppressHydrationWarning
      className={cn('flex items-start gap-1.5', soon ? 'font-medium text-warning' : 'text-muted-foreground')}
    >
      <Clock aria-hidden="true" className="mt-[3px] size-3.5 shrink-0" />
      <span className="min-w-0">{text}</span>
    </span>
  )
}

function FulfillmentLabel({ product }: { product: StoreProduct }) {
  const Icon = product.fulfillment_mode === 'pickup' ? MapPin : product.fulfillment_mode === 'delivery' ? Truck : Store
  return (
    <span className="flex items-start gap-1.5 text-muted-foreground">
      <Icon aria-hidden="true" className="mt-[3px] size-3.5 shrink-0" />
      <span className="min-w-0">{MERCH_FULFILLMENT_MODE_LABEL[product.fulfillment_mode]}</span>
    </span>
  )
}

// Radix Select items cannot use '' as a value: "no filter" uses this one
const ANY = 'any'

function FilterSelect({
  label,
  value,
  options: known,
  unknownLabel,
  onChange,
}: {
  label: string
  value: string
  options: { value: string; label: string }[]
  /** Shown when the URL filters on something that is not an option (an old link). */
  unknownLabel?: string
  onChange: (value: string) => void
}) {
  // Radix shows an empty box for a value it has no item for
  const options =
    unknownLabel && value && !known.some((o) => o.value === value) ? [...known, { value, label: unknownLabel }] : known
  return (
    <div className="flex min-w-0 flex-col gap-1 last:col-span-2">
      <span className="px-1 text-[13px] font-medium text-muted-foreground">{label}</span>
      <Select value={value || ANY} onValueChange={(v) => onChange(v === ANY ? '' : v)}>
        <SelectTrigger aria-label={label} className="w-full bg-card">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((o) => (
            <SelectItem key={o.value || ANY} value={o.value || ANY}>
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}

export function Storefront({ data, filters }: { data: MarketplaceData; filters: MarketplaceFilters }) {
  const { products, sellers, events, sellerNames } = data
  const cart = useMerchCart()
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const [selected, setSelected] = useState<StoreProduct | null>(null)
  const filtered = Boolean(filters.organizer || filters.event || filters.fulfillment)

  function setFilter(key: keyof MarketplaceFilters, value: string) {
    const params = new URLSearchParams(searchParams?.toString() ?? '')
    if (value) params.set(key, value)
    else params.delete(key)
    const query = params.toString()
    router.push(query ? `${pathname}?${query}` : pathname)
  }

  return (
    <div className="flex flex-col gap-5 px-5 pt-3">
      <div className="grid grid-cols-2 gap-2.5">
        <FilterSelect
          label="Seller"
          unknownLabel="Seller not available"
          value={filters.organizer ?? ''}
          onChange={(v) => setFilter('organizer', v)}
          options={[{ value: '', label: 'All sellers' }, ...sellers.map((s) => ({ value: s.id, label: s.name }))]}
        />
        <FilterSelect
          label="Event"
          unknownLabel="Event not available"
          value={filters.event ?? ''}
          onChange={(v) => setFilter('event', v)}
          options={[{ value: '', label: 'All merch' }, ...events.map((e) => ({ value: e.id, label: e.name }))]}
        />
        <FilterSelect
          label="Get it by"
          value={filters.fulfillment ?? ''}
          onChange={(v) => setFilter('fulfillment', v)}
          options={[
            { value: '', label: 'Pickup or delivery' },
            { value: 'pickup', label: 'Pickup at REPC' },
            { value: 'delivery', label: 'Delivery' },
          ]}
        />
      </div>

      {products.length === 0 ? (
        <EmptyState icon={Shirt} title={filtered ? 'Nothing matches these filters' : 'No merch on sale right now'}>
          {filtered ? 'Try another seller or event.' : 'Check back soon. Organizers add new merch all the time.'}
        </EmptyState>
      ) : (
        <div className="grid grid-cols-2 gap-3">
          {products.map((product) => {
            const stock = productStock(product)
            const level = stockLevel(stock, product.low_stock_threshold)
            return (
              <button
                key={product.id}
                type="button"
                onClick={() => setSelected(product)}
                className="flex cursor-pointer flex-col overflow-hidden rounded-3xl bg-card text-left outline-none transition-transform focus-visible:ring-[3px] focus-visible:ring-ring/50 active:scale-[0.98]"
              >
                <span className="relative block w-full">
                  <ProductThumb imagePath={product.image_path} name={product.name} className="aspect-square w-full" />
                  {/* Solid tags, so they stay readable on any photo. */}
                  {level === 'out' && (
                    <StatusTag tone="destructive" className="absolute top-2.5 left-2.5 bg-card">Sold out</StatusTag>
                  )}
                  {level === 'low' && (
                    <StatusTag tone="warning" className="absolute top-2.5 left-2.5">Few left</StatusTag>
                  )}
                </span>
                <span className="flex w-full min-w-0 flex-col gap-1 p-3.5 text-[13px] leading-5">
                  <span className="truncate text-muted-foreground">
                    {sellerNames[product.organizer_id] ?? 'Organizer'}
                  </span>
                  <span className="line-clamp-2 text-[15px] leading-snug font-semibold wrap-break-word">{product.name}</span>
                  <span className="mb-1 text-[17px] font-semibold tabular-nums">{formatRM(product.price)}</span>
                  <FulfillmentLabel product={product} />
                  <DeadlineLabel deadline={product.order_deadline} />
                </span>
              </button>
            )
          })}
        </div>
      )}

      {cart.count > 0 && (
        // The layout already keeps the space of the bottom menu free.
        <Link
          href="/runner/merch/checkout"
          className="sticky bottom-0 z-30 flex min-h-14 items-center justify-between gap-3 rounded-full bg-primary py-2 pr-4 pl-6 font-semibold text-primary-foreground shadow-lg outline-none transition-transform focus-visible:ring-[3px] focus-visible:ring-ring/50 active:scale-[0.98]"
        >
          <span className="flex items-center gap-2.5">
            <ShoppingCart aria-hidden="true" className="size-5" />
            {cart.count} {cart.count === 1 ? 'item' : 'items'}
          </span>
          <span className="flex items-center gap-1 tabular-nums">
            {formatRM(cart.subtotal)}
            <ChevronRight aria-hidden="true" className="size-5" />
          </span>
        </Link>
      )}

      <ProductSheet
        product={selected}
        sellerName={selected ? sellerNames[selected.organizer_id] ?? 'Organizer' : ''}
        onClose={() => setSelected(null)}
        inCart={(variantId) => cart.lines.find((l) => l.variantId === variantId)?.quantity ?? 0}
        onAdd={(variant, quantity) => {
          if (!selected) return
          cart.add({
            variantId: variant.id,
            productId: selected.id,
            name: selected.name,
            variantLabel: variantLabel(variant),
            price: selected.price,
            imagePath: selected.image_path,
            quantity,
            organizerId: selected.organizer_id,
            eventId: selected.event_id,
            fulfillmentMode: selected.fulfillment_mode,
            deliveryFee: selected.delivery_fee,
            orderDeadline: selected.order_deadline,
          })
          setSelected(null)
        }}
      />
    </div>
  )
}

function ProductSheet({
  product,
  sellerName,
  onClose,
  onAdd,
  inCart,
}: {
  product: StoreProduct | null
  sellerName: string
  onClose: () => void
  onAdd: (variant: MerchVariant, quantity: number) => void
  inCart: (variantId: string) => number
}) {
  return (
    <Dialog.Root open={!!product} onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[60] bg-black/60 backdrop-blur-sm data-[state=open]:animate-in data-[state=open]:fade-in-0" />
        <Dialog.Content
          aria-describedby={undefined}
          className="fixed inset-x-0 bottom-0 z-[61] mx-auto w-full max-h-[88dvh] max-w-md overflow-y-auto rounded-t-3xl bg-card [@media(min-height:600px)]:scroll-pb-36 pb-[env(safe-area-inset-bottom)] outline-none data-[state=open]:animate-in data-[state=open]:slide-in-from-bottom"
        >
          {/* key resets the variant/quantity picker for each product */}
          {product && <ProductSheetBody key={product.id} {...{ product, sellerName, onClose, onAdd, inCart }} />}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

function ProductSheetBody({
  product,
  sellerName,
  onClose,
  onAdd,
  inCart,
}: {
  product: StoreProduct
  sellerName: string
  onClose: () => void
  onAdd: (variant: MerchVariant, quantity: number) => void
  inCart: (variantId: string) => number
}) {
  const [deadlineClosed, setDeadlineClosed] = useState(() => isMerchDeadlinePassed(product.order_deadline))
  const disabled = deadlineClosed || isMerchDeadlinePassed(product.order_deadline)
  const variants = product.merch_variants
  const firstAvailable = variants.find((v) => v.stock > 0) ?? null
  const [variantId, setVariantId] = useState<string | null>(
    variants.length === 1 ? variants[0].id : firstAvailable?.id ?? null
  )
  const [quantity, setQuantity] = useState(1)

  const variant = variants.find((v) => v.id === variantId) ?? null
  const alreadyInCart = variant ? inCart(variant.id) : 0
  const maxQty = variant ? Math.max(0, Math.min(variant.stock, MERCH_MAX_QTY_PER_ITEM) - alreadyInCart) : 0
  const qty = Math.min(quantity, Math.max(maxQty, 1))
  const canAdd = !disabled && !!variant && maxQty > 0
  const singleSku = variants.length === 1 && !variants[0].size && !variants[0].color

  function addLabel() {
    if (disabled) return 'Orders closed'
    if (!variant) return firstAvailable ? 'Choose a size' : 'Sold out'
    if (variant.stock <= 0) return 'Sold out'
    if (maxQty === 0) return 'Limit reached'
    return `Add to cart · ${formatRM(product.price * qty)}`
  }

  return (
    <div className="flex flex-col">
      <div className="relative">
        <ProductThumb imagePath={product.image_path} name={product.name} className={cn('w-full', product.image_path ? 'aspect-[4/3]' : 'h-36')} />
        <Dialog.Close
          aria-label="Close"
          className="absolute top-3 right-3 flex size-11 cursor-pointer items-center justify-center rounded-full bg-card text-foreground shadow-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          <X aria-hidden="true" className="size-5" />
        </Dialog.Close>
      </div>

      <div className="p-5 flex flex-col gap-5">
        <div>
          <p className="text-sm text-muted-foreground">Sold by {sellerName}</p>
          <Dialog.Title className="mt-0.5 text-[22px] leading-tight font-semibold text-balance wrap-break-word">{product.name}</Dialog.Title>
          <p className="mt-1.5 text-xl font-semibold tabular-nums">{formatRM(product.price)}</p>
          {product.description && (
            <p className="mt-3 text-[15px] leading-relaxed whitespace-pre-line text-pretty wrap-break-word text-muted-foreground">{product.description}</p>
          )}
        </div>

        <div className="flex flex-col gap-2 rounded-2xl bg-muted p-4 text-sm text-muted-foreground">
          <DeadlineLabel deadline={product.order_deadline} />
          {product.fulfillment_mode !== 'delivery' && (
            <span className="flex items-start gap-1.5">
              <MapPin aria-hidden="true" className="mt-[3px] size-3.5 shrink-0" />
              <span className="min-w-0">
                Pickup at REPC{product.events ? ` for ${product.events.name}` : ''}
                {product.events?.location ? ` (${product.events.location})` : ''}
              </span>
            </span>
          )}
          {product.fulfillment_mode !== 'pickup' && (
            <span className="flex items-start gap-1.5">
              <Truck aria-hidden="true" className="mt-[3px] size-3.5 shrink-0" />
              <span className="min-w-0">
                Delivery by the organizer · {product.delivery_fee > 0 ? `${formatRM(product.delivery_fee)} per order` : 'free'}
                {product.delivery_notes ? ` · ${product.delivery_notes}` : ''}
              </span>
            </span>
          )}
        </div>

        {!singleSku && (
          <div role="group" aria-labelledby="choose-variant" className="flex flex-col gap-2">
            <span id="choose-variant" className="font-semibold">Choose size / variant</span>
            <div className="flex flex-wrap gap-2">
              {variants.map((v) => {
                const out = v.stock <= 0
                const active = v.id === variantId
                return (
                  <button
                    key={v.id}
                    type="button"
                    disabled={out}
                    aria-pressed={active}
                    onClick={() => {
                      setVariantId(v.id)
                      setQuantity(1)
                    }}
                    className="min-h-11 min-w-[52px] cursor-pointer rounded-full border border-input px-4 text-sm font-medium outline-none transition-colors hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:pointer-events-none disabled:border-dashed disabled:text-muted-foreground disabled:line-through aria-pressed:border-transparent aria-pressed:bg-secondary aria-pressed:text-secondary-foreground forced-colors:aria-pressed:outline-2"
                  >
                    {variantLabel(v)}
                  </button>
                )
              })}
            </div>
            {variant && variant.stock > 0 && variant.stock <= product.low_stock_threshold && (
              <span className="text-sm font-medium text-warning">Only {variant.stock} left</span>
            )}
          </div>
        )}

        <div className="flex items-center justify-between">
          <span className="font-semibold">Quantity</span>
          <QuantityStepper value={qty} max={maxQty} onChange={setQuantity} disabled={!canAdd} />
        </div>

        {variant && alreadyInCart > 0 && (
          <p className="-mt-3 text-sm text-muted-foreground">
            {alreadyInCart} already in your cart{maxQty === 0 ? ' — that’s the most you can add.' : '.'}
          </p>
        )}

        {/* Stays in view while the details above scroll, if the screen is tall enough for both. */}
        <div className="bottom-0 [@media(min-height:600px)]:sticky -mx-5 -mb-5 flex flex-col gap-1 bg-card px-5 pt-2 pb-3">
          <Button
            type="button"
            size="lg"
            disabled={!canAdd}
            onClick={() => {
              if (isMerchDeadlinePassed(product.order_deadline)) {
                setDeadlineClosed(true)
                return
              }
              if (variant) onAdd(variant, qty)
            }}
            className="w-full"
          >
            <ShoppingCart aria-hidden="true" />
            {addLabel()}
          </Button>
          <Button type="button" variant="ghost" onClick={onClose} className="w-full">
            Keep browsing
          </Button>
        </div>
      </div>
    </div>
  )
}

const STEP_BUTTON =
  'flex size-11 cursor-pointer items-center justify-center rounded-full outline-none transition-colors hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-40'

export function QuantityStepper({
  value,
  max,
  min = 1,
  onChange,
  disabled,
}: {
  value: number
  max: number
  min?: number
  onChange: (value: number) => void
  disabled?: boolean
}) {
  return (
    <div className="flex w-fit items-center rounded-full bg-muted">
      <button
        type="button"
        aria-label="Decrease quantity"
        disabled={disabled || value <= min}
        onClick={() => onChange(value - 1)}
        className={STEP_BUTTON}
      >
        <Minus aria-hidden="true" className="size-[18px]" />
      </button>
      <span className="min-w-7 text-center font-semibold tabular-nums">{value}</span>
      <button
        type="button"
        aria-label="Increase quantity"
        disabled={disabled || value >= max}
        onClick={() => onChange(value + 1)}
        className={STEP_BUTTON}
      >
        <Plus aria-hidden="true" className="size-[18px]" />
      </button>
    </div>
  )
}
