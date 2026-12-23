'use client'

import { CircleAlert, CreditCard, Landmark, LoaderCircle, Lock, MapPin, ShoppingCart, Trash2, Truck, type LucideIcon } from "lucide-react"
import { useEffect, useMemo, useState, useTransition } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { EmptyState } from '@/components/app/empty-state'
import { SegmentedControl } from '@/components/app/segmented-control'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import {
  MALAYSIA_STATES,
  MERCH_MAX_QTY_PER_ITEM,
  MERCH_PAYMENT_METHOD_LABEL,
  MERCH_RESERVATION_MINUTES,
  formatMerchDeadline,
  formatRM,
  groupCheckoutLines,
  isMerchDeadlinePassed,
  resolveFulfillment,
  validateShippingAddress,
  variantLabel,
  type MerchCartLine,
  type MerchFulfillmentMethod,
  type MerchPaymentMethod,
  type MerchShippingAddress,
} from '@/lib/merch'
import { cn } from '@/lib/utils'
import { startMerchCheckout } from '@/components/merch/store-actions'
import { useMerchCart } from './use-merch-cart'
import { DetailRow } from '@/components/app/detail-row'
import { Notice } from '@/components/app/notice'
import { ProductThumb } from './store-ui'
import { QuantityStepper } from './storefront'
import { getCartProducts, type CheckoutData, type StoreProduct } from './queries'

type CheckoutLine = MerchCartLine & {
  stock: number
  eventName: string | null
  problem: string | null
}

const PAYMENT_OPTIONS: { method: MerchPaymentMethod; icon: LucideIcon; hint: string }[] = [
  { method: 'fpx', icon: Landmark, hint: 'Maybank2u, CIMB Clicks, Public Bank & more' },
  { method: 'card', icon: CreditCard, hint: 'Visa / Mastercard' },
]

const FULFILLMENT_OPTIONS = [
  { value: 'pickup', label: 'Pickup', icon: MapPin },
  { value: 'delivery', label: 'Delivery', icon: Truck },
] as const

const EMPTY_ADDRESS: MerchShippingAddress = {
  recipient_name: '',
  phone: '',
  line1: '',
  line2: '',
  postcode: '',
  city: '',
  state: '',
}

const SECTION = 'flex flex-col rounded-3xl bg-card'

// Re-check the saved cart against the products as they are now: prices,
// deadlines and fulfilment options may have changed, and items may have been
// hidden or sold out since the cart was saved.
function toCheckoutLines(lines: MerchCartLine[], products: StoreProduct[] | null): CheckoutLine[] {
  const variants = new Map(
    (products ?? []).flatMap((p) => p.merch_variants.map((v) => [v.id, { product: p, variant: v }] as const))
  )
  return lines.map((line) => {
    if (!products) return { ...line, stock: line.quantity, eventName: null, problem: null }
    const live = variants.get(line.variantId)
    if (!live) return { ...line, stock: 0, eventName: null, problem: 'No longer available' }
    const { product, variant } = live
    const refreshed: MerchCartLine = {
      ...line,
      name: product.name,
      variantLabel: variantLabel(variant),
      price: product.price,
      imagePath: product.image_path,
      organizerId: product.organizer_id,
      eventId: product.event_id,
      fulfillmentMode: product.fulfillment_mode,
      deliveryFee: product.delivery_fee,
      orderDeadline: product.order_deadline,
      // A choice that the product no longer offers is dropped
      fulfillment: product.fulfillment_mode === 'both' ? line.fulfillment : undefined,
    }
    const stock = variant.stock
    const problem = isMerchDeadlinePassed(product.order_deadline)
      ? `Orders closed on ${formatMerchDeadline(product.order_deadline)}`
      : stock <= 0
        ? 'Sold out'
        : line.quantity > stock
          ? `Only ${stock} left`
          : null
    return { ...refreshed, stock, eventName: product.events?.name ?? null, problem }
  })
}

export function Checkout({ data }: { data: CheckoutData }) {
  const { sellerNames, lastAddress } = data
  const router = useRouter()
  const cart = useMerchCart()
  // Rows are kept with the product-id set they were fetched for, so a
  // changed cart reads as loading instead of showing stale availability
  const [fetched, setFetched] = useState<{ key: string; rows: StoreProduct[] } | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [retryNonce, setRetryNonce] = useState(0)
  const [method, setMethod] = useState<MerchPaymentMethod>('fpx')
  const [address, setAddress] = useState<MerchShippingAddress>(() => ({ ...EMPTY_ADDRESS, ...lastAddress }))
  const [error, setError] = useState<string | null>(null)
  const [isPending, startTransition] = useTransition()

  const productIds = useMemo(
    () => [...new Set(cart.lines.map((l) => l.productId))].sort().join(','),
    [cart.lines]
  )

  useEffect(() => {
    let active = true
    const ids = productIds ? productIds.split(',') : []
    setLoadError(null)
    getCartProducts(createClient(), ids)
      .then((rows) => {
        if (active) setFetched({ key: productIds, rows })
      })
      .catch((err) => {
        if (active) setLoadError(err instanceof Error ? err.message : 'Could not load cart items')
      })
    return () => {
      active = false
    }
  }, [productIds, retryNonce])

  const products = fetched?.key === productIds ? fetched.rows : null

  const lines = useMemo(() => toCheckoutLines(cart.lines, products), [cart.lines, products])
  const unchosen = lines.filter((l) => !l.problem && resolveFulfillment(l) === null)
  const payable = lines.filter((l) => !l.problem && resolveFulfillment(l) !== null)
  const groups = groupCheckoutLines(payable)
  const total = groups.reduce((sum, g) => sum + g.total, 0)
  const hasProblems = lines.some((l) => l.problem)
  const needsAddress = groups.some((g) => g.fulfillment === 'delivery')
  const addressError = needsAddress ? validateShippingAddress(address) : null
  const loading = products === null && !loadError && cart.lines.length > 0
  const canPay =
    !loading && payable.length > 0 && !hasProblems && unchosen.length === 0 && !addressError && !isPending

  function placeOrder() {
    setError(null)
    startTransition(async () => {
      const result = await startMerchCheckout({
        items: payable.map((l) => ({
          variantId: l.variantId,
          quantity: l.quantity,
          fulfillment: resolveFulfillment(l) as MerchFulfillmentMethod,
        })),
        method,
        shippingAddress: needsAddress ? address : null,
      })
      if (!result.ok) {
        setError(result.error)
        if (result.checkoutId) {
          // The payment-request POST failed, but merch_checkout already
          // reserved the stock in this pending checkout — the cart must not
          // start a second one. Resume the SAME checkout from its page.
          cart.clear()
          router.push(`/runner/merch/checkouts/${result.checkoutId}`)
        }
        router.refresh()
        return
      }
      // Items are now reserved in the pending checkout — the cart's job is
      // done. HitPay hosted checkout is off-app: full navigation (never a
      // client-side route). Confirmation is webhook-driven; HitPay returns
      // the runner to the checkout page.
      cart.clear()
      window.location.href = result.data.checkoutUrl
    })
  }

  if (cart.lines.length === 0) {
    return (
      <div className="px-5 pt-3">
        <EmptyState
          icon={ShoppingCart}
          title="Your cart is empty"
          action={
            <Button asChild>
              <Link href="/runner/merch">Browse merch</Link>
            </Button>
          }
        />
      </div>
    )
  }

  const problemLines = lines.filter((l) => l.problem)
  const unchosenSet = new Set(unchosen.map((l) => l.variantId))

  return (
    <div className="flex flex-col gap-4 px-5 pt-3">
      {loading && (
        <div role="status" className="flex items-center justify-center gap-2 py-6 text-sm text-muted-foreground">
          <LoaderCircle aria-hidden="true" className="size-[18px] animate-spin" />
          Checking your cart…
        </div>
      )}

      {loadError && (
        <div className="flex items-center justify-between gap-3 rounded-2xl bg-destructive/10 py-3 pr-3 pl-4 text-sm text-destructive">
          <span className="min-w-0 wrap-break-word">Could not check cart availability: {loadError}</span>
          <Button type="button" variant="outline" size="sm" className="border-current" onClick={() => setRetryNonce((n) => n + 1)}>
            Retry
          </Button>
        </div>
      )}

      {/* Items that need attention */}
      {problemLines.length > 0 && (
        <section aria-labelledby="cart-problems" className={SECTION}>
          <h2 id="cart-problems" className="px-5 pt-5 font-semibold text-destructive">Needs your attention</h2>
          <ul className="divide-y divide-border px-5">
            {problemLines.map((line) => (
              <CartLineRow key={line.variantId} line={line} cart={cart} disabled={isPending} />
            ))}
          </ul>
        </section>
      )}

      {/* Items waiting for a pickup / delivery choice */}
      {unchosen.length > 0 && (
        <section aria-labelledby="cart-unchosen" className={SECTION}>
          <div className="px-5 pt-5">
            <h2 id="cart-unchosen" className="font-semibold">Choose pickup or delivery</h2>
            <p className="text-sm text-muted-foreground">These items can be collected at REPC or delivered.</p>
          </div>
          <ul className="divide-y divide-border px-5">
            {unchosen.map((line) => (
              <CartLineRow key={line.variantId} line={line} cart={cart} disabled={isPending} />
            ))}
          </ul>
        </section>
      )}

      {/* One card per order the checkout will create */}
      {groups.map((group) => {
        const first = group.lines[0] as CheckoutLine
        const seller = sellerNames[group.organizerId] ?? 'Organizer'
        return (
          <section key={group.key} aria-labelledby={`order-${group.key}`} className={SECTION}>
            <div className="flex items-start justify-between gap-3 pt-3 pr-3 pl-5">
              <div className="min-w-0 pt-2">
                <h2 id={`order-${group.key}`} className="font-semibold wrap-break-word">{seller}</h2>
                <p className="flex items-start gap-1.5 text-sm text-muted-foreground">
                  {group.fulfillment === 'pickup' ? (
                    <>
                      <MapPin aria-hidden="true" className="mt-[3px] size-3.5 shrink-0" />
                      <span className="min-w-0">Pickup at REPC{first.eventName ? ` · ${first.eventName}` : ''}</span>
                    </>
                  ) : (
                    <>
                      <Truck aria-hidden="true" className="mt-[3px] size-3.5 shrink-0" />
                      Delivered by the organizer
                    </>
                  )}
                </p>
              </div>
              <Button asChild variant="ghost" size="sm" className="text-primary">
                <Link href="/runner/merch">Add more</Link>
              </Button>
            </div>
            <ul className="divide-y divide-border px-5">
              {group.lines.map((line) => (
                <CartLineRow
                  key={line.variantId}
                  line={line as CheckoutLine}
                  cart={cart}
                  disabled={isPending}
                  showChoice={line.fulfillmentMode === 'both' && !unchosenSet.has(line.variantId)}
                />
              ))}
            </ul>
            <dl className="mx-5 flex flex-col gap-1 border-t border-border pt-3 pb-5 text-sm">
              <DetailRow label="Items">
                <span className="tabular-nums">{formatRM(group.subtotal)}</span>
              </DetailRow>
              {group.fulfillment === 'delivery' && (
                <DetailRow label="Delivery">
                  <span className="tabular-nums">{group.deliveryFee > 0 ? formatRM(group.deliveryFee) : 'Free'}</span>
                </DetailRow>
              )}
            </dl>
          </section>
        )
      })}

      {/* Delivery address */}
      {needsAddress && (
        <section aria-labelledby="delivery-address" className={cn(SECTION, 'gap-4 p-5')}>
          <div>
            <h2 id="delivery-address" className="font-semibold">Delivery address</h2>
            <p className="mt-0.5 text-sm text-pretty text-muted-foreground">
              Delivery is handled directly by the organizer. They use this address and phone number to send your order.
            </p>
          </div>
          <AddressField label="Recipient name" value={address.recipient_name} autoComplete="name"
            onChange={(v) => setAddress({ ...address, recipient_name: v })} maxLength={100} />
          <AddressField label="Phone" value={address.phone} autoComplete="tel" inputMode="tel"
            onChange={(v) => setAddress({ ...address, phone: v })} maxLength={20} placeholder="012-345 6789" />
          <AddressField label="Address line 1" value={address.line1} autoComplete="address-line1"
            onChange={(v) => setAddress({ ...address, line1: v })} maxLength={200} />
          <AddressField label="Address line 2 (optional)" value={address.line2 ?? ''} autoComplete="address-line2"
            onChange={(v) => setAddress({ ...address, line2: v })} maxLength={200} />
          <div className="grid grid-cols-[110px_minmax(0,1fr)] gap-2.5">
            <AddressField label="Postcode" value={address.postcode} autoComplete="postal-code" inputMode="numeric"
              onChange={(v) => setAddress({ ...address, postcode: v })} maxLength={5} />
            <AddressField label="City" value={address.city} autoComplete="address-level2"
              onChange={(v) => setAddress({ ...address, city: v })} maxLength={100} />
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="merch-address-state" className="text-sm font-medium">
              State
            </label>
            <Select value={address.state || undefined} onValueChange={(state) => setAddress({ ...address, state })}>
              <SelectTrigger id="merch-address-state" className="w-full text-base">
                <SelectValue placeholder="Choose a state" />
              </SelectTrigger>
              <SelectContent>
                {MALAYSIA_STATES.map((state) => (
                  <SelectItem key={state} value={state}>
                    {state}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {addressError && <p className="text-sm text-muted-foreground">{addressError}</p>}
        </section>
      )}

      {/* Payment method */}
      <section aria-labelledby="pay-with" className={cn(SECTION, 'gap-3 p-5')}>
        <h2 id="pay-with" className="font-semibold">Pay with</h2>
        <div role="radiogroup" aria-label="Payment method" className="flex flex-col gap-2">
          {PAYMENT_OPTIONS.map((option) => {
            const active = method === option.method
            return (
              <button
                key={option.method}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => setMethod(option.method)}
                className={cn(
                  'flex min-h-[68px] cursor-pointer items-center gap-3.5 rounded-2xl px-4 py-3 text-left outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50 forced-colors:border',
                  active ? 'bg-secondary text-secondary-foreground' : 'bg-muted hover:bg-accent'
                )}
              >
                <option.icon aria-hidden="true" className="size-[22px] shrink-0" />
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold">{MERCH_PAYMENT_METHOD_LABEL[option.method]}</span>
                  <span className={cn('block text-[13px]', !active && 'text-muted-foreground')}>{option.hint}</span>
                </span>
                <span
                  aria-hidden="true"
                  className={cn(
                    'flex size-5 shrink-0 items-center justify-center rounded-full border-2',
                    active ? 'border-current' : 'border-input'
                  )}
                >
                  {active && <span className="size-2.5 rounded-full bg-current" />}
                </span>
              </button>
            )
          })}
        </div>
      </section>

      {/* Total + pay */}
      <section aria-label="Total" className={cn(SECTION, 'gap-4 p-5')}>
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="font-semibold">Total</p>
            {groups.length > 1 && (
              <p className="text-[13px] text-muted-foreground">
                One payment · {groups.length} orders, one per seller
              </p>
            )}
          </div>
          <span className="text-2xl font-semibold tracking-tight whitespace-nowrap tabular-nums">{formatRM(total)}</span>
        </div>

        {hasProblems ? (
          <Notice tone="error" icon={CircleAlert}>
            Some items changed since you added them. Update or remove them to continue.
          </Notice>
        ) : unchosen.length > 0 ? (
          <Notice tone="warn" icon={CircleAlert}>
            Choose pickup or delivery for every item to continue.
          </Notice>
        ) : null}

        {error && (
          <Notice tone="error" icon={CircleAlert}>
            {error}
          </Notice>
        )}

        <Button type="button" size="lg" onClick={placeOrder} disabled={!canPay} className="w-full">
          {isPending ? (
            <>
              <LoaderCircle aria-hidden="true" className="animate-spin" />
              Reserving your items…
            </>
          ) : (
            <>
              <Lock aria-hidden="true" />
              Proceed to payment
            </>
          )}
        </Button>
        <p className="-mt-1 text-center text-[13px] text-muted-foreground">
          Items are held for {MERCH_RESERVATION_MINUTES} minutes while you pay.
        </p>
      </section>
    </div>
  )
}

function CartLineRow({
  line,
  cart,
  disabled,
  showChoice = true,
}: {
  line: CheckoutLine
  cart: ReturnType<typeof useMerchCart>
  disabled: boolean
  showChoice?: boolean
}) {
  const choice = resolveFulfillment(line)
  return (
    <li className="flex gap-3.5 py-4">
      <ProductThumb imagePath={line.imagePath} name={line.name} className="size-12 shrink-0 rounded-2xl min-[380px]:size-16" />
      <div className="flex min-w-0 flex-1 flex-col gap-2.5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="line-clamp-2 leading-snug font-semibold wrap-break-word">{line.name}</p>
            <p className="text-sm text-muted-foreground">{line.variantLabel}</p>
          </div>
          <span className="leading-snug font-semibold whitespace-nowrap tabular-nums">
            {formatRM(line.price * line.quantity)}
          </span>
        </div>

        {line.fulfillmentMode === 'both' && !line.problem && showChoice && (
          <SegmentedControl
            label={`How to get ${line.name}`}
            options={FULFILLMENT_OPTIONS}
            value={choice ?? undefined}
            onChange={(option) => cart.setFulfillment(line.variantId, option)}
            disabled={disabled}
            className="max-[379px]:[&_label]:px-1 max-[379px]:[&_svg]:hidden"
          />
        )}

        <div className="flex items-center justify-between gap-2">
          {line.stock > 0 && !line.problem?.startsWith('Orders closed') ? (
            <QuantityStepper
              value={Math.min(line.quantity, Math.max(line.stock, 1))}
              max={Math.min(line.stock, MERCH_MAX_QTY_PER_ITEM)}
              onChange={(q) => cart.setQuantity(line.variantId, q)}
              disabled={disabled}
            />
          ) : (
            <span />
          )}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="-mr-3 text-muted-foreground"
            onClick={() => cart.remove(line.variantId)}
            disabled={disabled}
          >
            <Trash2 aria-hidden="true" />
            {/* Only the icon on the narrowest phones, next to the quantity. */}
            <span className="max-[359px]:sr-only">Remove</span>
          </Button>
        </div>
        {line.problem && (
          <p className="text-sm font-medium text-destructive">
            {line.problem}
            {line.stock > 0 && line.quantity > line.stock && (
              <button
                type="button"
                className="ml-1 min-h-11 cursor-pointer px-2 underline underline-offset-2"
                onClick={() => cart.setQuantity(line.variantId, line.stock)}
              >
                Use {line.stock}
              </button>
            )}
          </p>
        )}
      </div>
    </li>
  )
}

function AddressField({
  label,
  value,
  onChange,
  ...input
}: {
  label: string
  value: string
  onChange: (value: string) => void
} & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>) {
  return (
    <label className="flex min-w-0 flex-col gap-1.5">
      <span className="text-sm font-medium">{label}</span>
      <Input {...input} value={value} onChange={(e) => onChange(e.target.value)} />
    </label>
  )
}
