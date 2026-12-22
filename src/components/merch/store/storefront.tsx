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
import { useMerchCart } from './use-merch-cart'
import { ProductThumb } from './store-ui'
import type { MarketplaceData, MarketplaceFilters, StoreProduct } from './queries'

function productStock(product: StoreProduct) {
  return product.merch_variants.reduce((sum, v) => sum + v.stock, 0)
}

const CLOSING_SOON_MS = 48 * 60 * 60 * 1000

function DeadlineLabel({ deadline, compact = false }: { deadline: string; compact?: boolean }) {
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
      className={`flex items-center gap-1 ${compact ? 'text-[11px]' : 'text-[12px]'} ${soon ? 'text-warning' : 'text-muted-foreground'}`}
    >
      <Clock className="size-[12px] shrink-0" />
      <span className="truncate">{text}</span>
    </span>
  )
}

function FulfillmentLabel({ product }: { product: StoreProduct }) {
  const Icon = product.fulfillment_mode === 'pickup' ? MapPin : product.fulfillment_mode === 'delivery' ? Truck : Store
  return (
    <span className="flex items-center gap-1 text-[11px] text-muted-foreground">
      <Icon className="size-[12px] shrink-0" />
      <span className="truncate">{MERCH_FULFILLMENT_MODE_LABEL[product.fulfillment_mode]}</span>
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
    <div className="flex-1 min-w-[140px] flex flex-col gap-1">
      <span className="text-[11px] font-medium text-muted-foreground px-1">{label}</span>
      <Select value={value || ANY} onValueChange={(v) => onChange(v === ANY ? '' : v)}>
        <SelectTrigger aria-label={label} className="w-full h-10 rounded-xl bg-card text-[13px]">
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
    <div className="flex flex-col px-5 pt-5 gap-5">
      <div className="flex flex-wrap gap-2">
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
        <div className="bg-card rounded-2xl border border-border/60 p-8 flex flex-col items-center text-center">
          <div className="w-14 h-14 bg-muted rounded-full flex items-center justify-center mb-3">
            <Shirt className="size-[28px] text-muted-foreground" />
          </div>
          <p className="text-[15px] font-medium text-foreground mb-1">
            {filtered ? 'Nothing matches these filters' : 'No merch on sale right now'}
          </p>
          <p className="text-[12px] text-muted-foreground">
            {filtered ? 'Try another seller or event.' : 'Check back soon. Organizers add new merch all the time.'}
          </p>
        </div>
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
                className="text-left bg-card rounded-2xl border border-border/60 overflow-hidden flex flex-col active:scale-[0.98] transition-transform"
              >
                <div className="relative">
                  <ProductThumb imagePath={product.image_path} name={product.name} className="aspect-square w-full" />
                  {level === 'out' && (
                    <span className="absolute top-2 left-2 px-2 py-0.5 rounded-md bg-background/85 text-[11px] font-medium text-destructive">
                      Sold out
                    </span>
                  )}
                  {level === 'low' && (
                    <span className="absolute top-2 left-2 px-2 py-0.5 rounded-md bg-background/85 text-[11px] font-medium text-warning">
                      Few left
                    </span>
                  )}
                </div>
                <div className="p-3 flex flex-col gap-1 min-w-0">
                  <span className="text-[11px] font-medium text-primary truncate">
                    {sellerNames[product.organizer_id] ?? 'Organizer'}
                  </span>
                  <span className="text-[13px] font-medium text-foreground leading-tight line-clamp-2">{product.name}</span>
                  <span className="text-[13px] font-mono font-medium tabular-nums text-foreground">{formatRM(product.price)}</span>
                  <FulfillmentLabel product={product} />
                  <DeadlineLabel deadline={product.order_deadline} compact />
                </div>
              </button>
            )
          })}
        </div>
      )}

      {cart.count > 0 && (
        <div className="sticky bottom-[92px] z-30 mt-2">
          <Link
            href="/runner/merch/checkout"
            className="flex items-center justify-between gap-3 w-full px-4 py-3.5 rounded-2xl bg-primary text-primary-foreground shadow-[0_12px_32px_rgba(0,0,0,0.55)] active:scale-[0.98] transition-transform"
          >
            <span className="flex items-center gap-2 text-[13px] font-medium">
              <ShoppingCart className="size-[20px]" />
              {cart.count} {cart.count === 1 ? 'item' : 'items'}
            </span>
            <span className="flex items-center gap-1 text-[14px] font-medium">
              {formatRM(cart.subtotal)}
              <ChevronRight className="size-[18px]" />
            </span>
          </Link>
        </div>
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
          className="fixed inset-x-0 bottom-0 z-[61] mx-auto w-full max-w-md max-h-[88dvh] overflow-y-auto rounded-t-3xl bg-card border-t border-x border-border/60 pb-safe data-[state=open]:animate-in data-[state=open]:slide-in-from-bottom"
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
        <ProductThumb imagePath={product.image_path} name={product.name} className="aspect-[4/3] w-full" />
        <Dialog.Close
          aria-label="Close"
          className="absolute top-3 right-3 w-9 h-9 rounded-full bg-background/80 text-foreground flex items-center justify-center"
        >
          <X className="size-[20px]" />
        </Dialog.Close>
      </div>

      <div className="p-5 flex flex-col gap-5">
        <div>
          <p className="text-[12px] font-medium text-primary mb-1">Sold by {sellerName}</p>
          <Dialog.Title className="text-[18px] font-medium text-foreground leading-tight">{product.name}</Dialog.Title>
          <p className="text-[16px] font-mono font-medium tabular-nums text-foreground mt-1">{formatRM(product.price)}</p>
          {product.description && (
            <p className="text-[13px] text-muted-foreground mt-3 leading-[20px] whitespace-pre-line">{product.description}</p>
          )}
        </div>

        <div className="flex flex-col gap-2 rounded-xl border border-border/60 p-3">
          <DeadlineLabel deadline={product.order_deadline} />
          {product.fulfillment_mode !== 'delivery' && (
            <span className="flex items-start gap-1.5 text-[12px] text-muted-foreground">
              <MapPin className="size-[14px] shrink-0 mt-0.5" />
              <span>
                Pickup at REPC{product.events ? ` for ${product.events.name}` : ''}
                {product.events?.location ? ` (${product.events.location})` : ''}
              </span>
            </span>
          )}
          {product.fulfillment_mode !== 'pickup' && (
            <span className="flex items-start gap-1.5 text-[12px] text-muted-foreground">
              <Truck className="size-[14px] shrink-0 mt-0.5" />
              <span>
                Delivery by the organizer · {product.delivery_fee > 0 ? `${formatRM(product.delivery_fee)} per order` : 'free'}
                {product.delivery_notes ? ` · ${product.delivery_notes}` : ''}
              </span>
            </span>
          )}
        </div>

        {!singleSku && (
          <div className="flex flex-col gap-2">
            <span className="text-[11px] font-medium text-muted-foreground">Choose size / variant</span>
            <div className="flex flex-wrap gap-2">
              {variants.map((v) => {
                const out = v.stock <= 0
                const active = v.id === variantId
                return (
                  <button
                    key={v.id}
                    type="button"
                    disabled={out}
                    onClick={() => {
                      setVariantId(v.id)
                      setQuantity(1)
                    }}
                    className={`min-w-[52px] px-3 py-2 rounded-xl border text-[13px] font-medium transition-colors ${
                      active
                        ? 'bg-primary border-primary text-primary-foreground'
                        : out
                          ? 'border-border text-muted-foreground/50 line-through'
                          : 'border-border text-foreground active:bg-muted'
                    }`}
                  >
                    {variantLabel(v)}
                  </button>
                )
              })}
            </div>
            {variant && variant.stock > 0 && variant.stock <= product.low_stock_threshold && (
              <span className="text-[12px] text-warning">Only {variant.stock} left</span>
            )}
          </div>
        )}

        <div className="flex items-center justify-between">
          <span className="text-[11px] font-medium text-muted-foreground">Quantity</span>
          <QuantityStepper value={qty} max={maxQty} onChange={setQuantity} disabled={!canAdd} />
        </div>

        {variant && alreadyInCart > 0 && (
          <p className="text-[12px] text-muted-foreground -mt-3">
            {alreadyInCart} already in your cart{maxQty === 0 ? ' — that’s the most you can add.' : '.'}
          </p>
        )}

        <button
          type="button"
          disabled={!canAdd}
          onClick={() => {
            if (isMerchDeadlinePassed(product.order_deadline)) {
              setDeadlineClosed(true)
              return
            }
            if (variant) onAdd(variant, qty)
          }}
          className="w-full py-3.5 rounded-xl bg-primary text-primary-foreground text-[14px] font-medium flex items-center justify-center gap-2 active:scale-[0.98] transition-transform disabled:opacity-40 disabled:active:scale-100"
        >
          <ShoppingCart className="size-[18px]" />
          {addLabel()}
        </button>
        <button type="button" onClick={onClose} className="text-[13px] font-medium text-muted-foreground -mt-2 py-2">
          Keep browsing
        </button>
      </div>
    </div>
  )
}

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
    <div className="flex items-center rounded-xl border border-border overflow-hidden">
      <button
        type="button"
        aria-label="Decrease quantity"
        disabled={disabled || value <= min}
        onClick={() => onChange(value - 1)}
        className="w-9 h-9 flex items-center justify-center text-foreground disabled:text-muted-foreground/50 active:bg-muted"
      >
        <Minus className="size-[18px]" />
      </button>
      <span className="w-9 text-center text-[14px] font-medium font-mono text-foreground tabular-nums">{value}</span>
      <button
        type="button"
        aria-label="Increase quantity"
        disabled={disabled || value >= max}
        onClick={() => onChange(value + 1)}
        className="w-9 h-9 flex items-center justify-center text-foreground disabled:text-muted-foreground/50 active:bg-muted"
      >
        <Plus className="size-[18px]" />
      </button>
    </div>
  )
}
