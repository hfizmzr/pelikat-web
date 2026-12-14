'use client'

import { CircleAlert, CreditCard, Landmark, LoaderCircle, Lock, MapPin, ShoppingCart, Trash2, Truck, type LucideIcon } from "lucide-react"
import { useEffect, useMemo, useState, useTransition } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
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
import { startMerchCheckout } from '@/components/merch/store-actions'
import { useMerchCart } from './use-merch-cart'
import { Notice, ProductThumb } from './store-ui'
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

const EMPTY_ADDRESS: MerchShippingAddress = {
  recipient_name: '',
  phone: '',
  line1: '',
  line2: '',
  postcode: '',
  city: '',
  state: '',
}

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
      <div className="px-5 py-10 flex flex-col items-center text-center gap-3">
        <div className="w-16 h-16 bg-card rounded-full flex items-center justify-center border border-border/60">
          <ShoppingCart className="size-[32px] text-muted-foreground" />
        </div>
        <p className="text-[15px] font-medium text-foreground">Your cart is empty</p>
        <Link
          href="/runner/merch"
          className="mt-2 px-6 py-3 rounded-xl bg-primary text-primary-foreground text-[13px] font-medium"
        >
          Browse merch
        </Link>
      </div>
    )
  }

  const problemLines = lines.filter((l) => l.problem)
  const unchosenSet = new Set(unchosen.map((l) => l.variantId))

  return (
    <div className="flex flex-col px-5 py-5 gap-5">
      {loading && (
        <div className="flex items-center justify-center gap-2 py-6 text-[13px] text-muted-foreground">
          <LoaderCircle className="size-[18px] animate-spin" />
          Checking your cart…
        </div>
      )}

      {loadError && (
        <div className="rounded-2xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-[13px] text-destructive flex items-center justify-between gap-3">
          <span>Could not check cart availability: {loadError}</span>
          <button
            type="button"
            onClick={() => setRetryNonce((n) => n + 1)}
            className="shrink-0 rounded-lg border border-destructive/40 px-3 py-1.5 text-[12px] font-medium hover:bg-destructive/10"
          >
            Retry
          </button>
        </div>
      )}

      {/* Items that need attention */}
      {problemLines.length > 0 && (
        <section className="bg-card rounded-2xl border border-destructive/30 overflow-hidden">
          <div className="px-4 py-3 border-b border-border/60 text-[14px] font-medium text-foreground">
            Needs your attention
          </div>
          <ul className="divide-y divide-border/50">
            {problemLines.map((line) => (
              <CartLineRow key={line.variantId} line={line} cart={cart} disabled={isPending} />
            ))}
          </ul>
        </section>
      )}

      {/* Items waiting for a pickup / delivery choice */}
      {unchosen.length > 0 && (
        <section className="bg-card rounded-2xl border border-warning/30 overflow-hidden">
          <div className="px-4 py-3 border-b border-border/60 flex flex-col">
            <span className="text-[14px] font-medium text-foreground">Choose pickup or delivery</span>
            <span className="text-[12px] text-muted-foreground">These items can be collected at REPC or delivered.</span>
          </div>
          <ul className="divide-y divide-border/50">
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
          <section key={group.key} className="bg-card rounded-2xl border border-border/60 overflow-hidden">
            <div className="px-4 py-3 border-b border-border/60 flex items-start justify-between gap-3">
              <div className="flex flex-col min-w-0">
                <span className="text-[14px] font-medium text-foreground truncate">{seller}</span>
                <span className="flex items-center gap-1 text-[12px] text-muted-foreground">
                  {group.fulfillment === 'pickup' ? (
                    <>
                      <MapPin className="size-[13px] shrink-0" />
                      <span className="truncate">Pickup at REPC{first.eventName ? ` · ${first.eventName}` : ''}</span>
                    </>
                  ) : (
                    <>
                      <Truck className="size-[13px] shrink-0" />
                      Delivered by the organizer
                    </>
                  )}
                </span>
              </div>
              <Link href="/runner/merch" className="text-[12px] font-medium text-primary whitespace-nowrap">
                Add more
              </Link>
            </div>
            <ul className="divide-y divide-border/50">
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
            <div className="px-4 py-3 bg-muted/40 border-t border-border/40 flex flex-col gap-1 text-[12px]">
              <div className="flex justify-between">
                <span className="text-muted-foreground">Items</span>
                <span className="font-mono tabular-nums text-foreground">{formatRM(group.subtotal)}</span>
              </div>
              {group.fulfillment === 'delivery' && (
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Delivery</span>
                  <span className="font-mono tabular-nums text-foreground">
                    {group.deliveryFee > 0 ? formatRM(group.deliveryFee) : 'Free'}
                  </span>
                </div>
              )}
            </div>
          </section>
        )
      })}

      {/* Delivery address */}
      {needsAddress && (
        <section className="bg-card rounded-2xl border border-border/60 p-4 flex flex-col gap-3">
          <div className="flex flex-col gap-0.5">
            <span className="text-[14px] font-medium text-foreground">Delivery address</span>
            <span className="text-[12px] text-muted-foreground">
              Delivery is handled directly by the organizer. They use this address and phone number to send your order.
            </span>
          </div>
          <AddressField label="Recipient name" value={address.recipient_name} autoComplete="name"
            onChange={(v) => setAddress({ ...address, recipient_name: v })} maxLength={100} />
          <AddressField label="Phone" value={address.phone} autoComplete="tel" inputMode="tel"
            onChange={(v) => setAddress({ ...address, phone: v })} maxLength={20} placeholder="012-345 6789" />
          <AddressField label="Address line 1" value={address.line1} autoComplete="address-line1"
            onChange={(v) => setAddress({ ...address, line1: v })} maxLength={200} />
          <AddressField label="Address line 2 (optional)" value={address.line2 ?? ''} autoComplete="address-line2"
            onChange={(v) => setAddress({ ...address, line2: v })} maxLength={200} />
          <div className="grid grid-cols-[110px_1fr] gap-2">
            <AddressField label="Postcode" value={address.postcode} autoComplete="postal-code" inputMode="numeric"
              onChange={(v) => setAddress({ ...address, postcode: v })} maxLength={5} />
            <AddressField label="City" value={address.city} autoComplete="address-level2"
              onChange={(v) => setAddress({ ...address, city: v })} maxLength={100} />
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor="merch-address-state" className="text-[11px] font-medium text-muted-foreground">
              State
            </label>
            <Select value={address.state || undefined} onValueChange={(state) => setAddress({ ...address, state })}>
              <SelectTrigger id="merch-address-state" className="w-full h-11 rounded-xl bg-background text-[14px]">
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
          {addressError && <p className="text-[12px] text-muted-foreground">{addressError}</p>}
        </section>
      )}

      {/* Payment method */}
      <section className="flex flex-col gap-2">
        <span className="text-[11px] font-medium text-muted-foreground px-1">Pay with</span>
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
                className={`flex items-center gap-3 p-4 rounded-2xl border text-left transition-colors ${
                  active ? 'bg-primary/10 border-primary' : 'bg-card border-border/60'
                }`}
              >
                <option.icon className={`size-[22px] ${active ? 'text-primary' : 'text-muted-foreground'}`} />
                <span className="flex-1 flex flex-col">
                  <span className="text-[14px] font-medium text-foreground">{MERCH_PAYMENT_METHOD_LABEL[option.method]}</span>
                  <span className="text-[11px] text-muted-foreground">{option.hint}</span>
                </span>
                <span
                  className={`w-5 h-5 rounded-full border-2 flex items-center justify-center ${
                    active ? 'border-primary' : 'border-border'
                  }`}
                >
                  {active && <span className="w-2.5 h-2.5 rounded-full bg-primary" />}
                </span>
              </button>
            )
          })}
        </div>
      </section>

      {/* Total + pay */}
      <section className="bg-card rounded-2xl border border-border/60 p-4 flex flex-col gap-4">
        <div className="flex items-center justify-between">
          <div className="flex flex-col">
            <span className="text-[14px] font-medium text-foreground">Total</span>
            {groups.length > 1 && (
              <span className="text-[11px] text-muted-foreground">
                One payment · {groups.length} orders, one per seller
              </span>
            )}
          </div>
          <span className="text-[20px] font-mono font-medium text-primary">{formatRM(total)}</span>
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

        <button
          type="button"
          onClick={placeOrder}
          disabled={!canPay}
          className="w-full py-3.5 rounded-xl bg-primary text-primary-foreground text-[14px] font-medium flex items-center justify-center gap-2 active:scale-[0.98] transition-transform disabled:opacity-40 disabled:active:scale-100"
        >
          {isPending ? (
            <>
              <LoaderCircle className="size-[18px] animate-spin" />
              Reserving your items…
            </>
          ) : (
            <>
              <Lock className="size-[18px]" />
              Proceed to payment
            </>
          )}
        </button>
        <p className="text-[11px] text-muted-foreground text-center -mt-1">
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
    <li className="p-4 flex gap-3">
      <ProductThumb imagePath={line.imagePath} name={line.name} className="w-14 h-14 rounded-xl shrink-0" />
      <div className="flex-1 min-w-0 flex flex-col gap-2">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="text-[13px] font-medium text-foreground leading-tight truncate">{line.name}</p>
            <p className="text-[11px] text-muted-foreground">{line.variantLabel}</p>
          </div>
          <span className="text-[13px] font-mono font-medium text-foreground whitespace-nowrap">
            {formatRM(line.price * line.quantity)}
          </span>
        </div>

        {line.fulfillmentMode === 'both' && !line.problem && showChoice && (
          <div role="radiogroup" aria-label={`How to get ${line.name}`} className="grid grid-cols-2 gap-2">
            {(['pickup', 'delivery'] as const).map((option) => (
              <button
                key={option}
                type="button"
                role="radio"
                aria-checked={choice === option}
                disabled={disabled}
                onClick={() => cart.setFulfillment(line.variantId, option)}
                className={`flex items-center justify-center gap-1.5 h-9 rounded-xl border text-[12px] font-medium transition-colors ${
                  choice === option
                    ? 'bg-primary/10 border-primary text-primary'
                    : 'border-border text-muted-foreground'
                }`}
              >
                {option === 'pickup' ? <MapPin className="size-[14px]" /> : <Truck className="size-[14px]" />}
                {option === 'pickup' ? 'Pickup' : 'Delivery'}
              </button>
            ))}
          </div>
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
          <button
            type="button"
            onClick={() => cart.remove(line.variantId)}
            disabled={disabled}
            className="text-[12px] font-medium text-muted-foreground flex items-center gap-1 py-1"
          >
            <Trash2 className="size-[16px]" />
            Remove
          </button>
        </div>
        {line.problem && (
          <p className="text-[12px] font-medium text-destructive">
            {line.problem}
            {line.stock > 0 && line.quantity > line.stock && (
              <button
                type="button"
                className="ml-2 underline underline-offset-2"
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
    <label className="flex flex-col gap-1">
      <span className="text-[11px] font-medium text-muted-foreground">{label}</span>
      <input
        {...input}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-11 rounded-xl border border-border bg-background px-3 text-[14px] text-foreground placeholder:text-muted-foreground/60"
      />
    </label>
  )
}
