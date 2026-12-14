'use client'

import { useCallback, useMemo, useSyncExternalStore } from 'react'
import { MERCH_MAX_QTY_PER_ITEM, type MerchCartLine, type MerchFulfillmentMethod } from '@/lib/merch'

// One cart for the whole marketplace (098), persisted in localStorage so it
// survives closing the PWA. localStorage can be missing or throw (private
// mode, blocked storage), so the in-memory copy is the source of truth and
// storage is best effort. Carts saved per event before 098
// (`pelikat:merch-cart:<eventId>`) are not migrated: their lines lack the
// organizer/fulfilment fields checkout needs.

export const MERCH_CART_STORAGE_KEY = 'pelikat:merch-cart'

const EMPTY: MerchCartLine[] = []
let cart: MerchCartLine[] | null = null
const listeners = new Set<() => void>()

const FULFILLMENT_MODES = new Set(['pickup', 'delivery', 'both'])

function isCartLine(value: unknown): value is MerchCartLine {
  const line = value as MerchCartLine
  return (
    typeof line?.variantId === 'string' &&
    typeof line.productId === 'string' &&
    typeof line.name === 'string' &&
    typeof line.price === 'number' &&
    Number.isInteger(line.quantity) &&
    line.quantity > 0 &&
    typeof line.organizerId === 'string' &&
    (line.eventId === null || typeof line.eventId === 'string') &&
    FULFILLMENT_MODES.has(line.fulfillmentMode) &&
    typeof line.deliveryFee === 'number' &&
    typeof line.orderDeadline === 'string' &&
    (line.fulfillment === undefined || line.fulfillment === 'pickup' || line.fulfillment === 'delivery')
  )
}

function load(): MerchCartLine[] {
  if (cart) return cart

  let lines = EMPTY
  try {
    const raw = window.localStorage.getItem(MERCH_CART_STORAGE_KEY)
    const parsed: unknown = raw ? JSON.parse(raw) : null
    if (Array.isArray(parsed)) lines = parsed.filter(isCartLine)
  } catch {
    // ignore unreadable storage
  }
  cart = lines
  return lines
}

function save(lines: MerchCartLine[]) {
  cart = lines
  try {
    if (lines.length === 0) window.localStorage.removeItem(MERCH_CART_STORAGE_KEY)
    else window.localStorage.setItem(MERCH_CART_STORAGE_KEY, JSON.stringify(lines))
  } catch {
    // keep the in-memory cart
  }
  listeners.forEach((listener) => listener())
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  const onStorage = (e: StorageEvent) => {
    if (e.key !== MERCH_CART_STORAGE_KEY) return
    cart = null
    listener()
  }
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', onStorage)
  }
}

/** Test hook: forget the in-memory copy so the next read goes to storage. */
export function resetMerchCartCache() {
  cart = null
}

export function useMerchCart() {
  const lines = useSyncExternalStore(subscribe, load, () => EMPTY)

  const add = useCallback((line: MerchCartLine) => {
    const current = load()
    const existing = current.find((l) => l.variantId === line.variantId)
    const next = existing
      ? current.map((l) =>
          l.variantId === line.variantId
            ? {
                ...line,
                fulfillment: l.fulfillment ?? line.fulfillment,
                quantity: Math.min(l.quantity + line.quantity, MERCH_MAX_QTY_PER_ITEM),
              }
            : l
        )
      : [...current, { ...line, quantity: Math.min(line.quantity, MERCH_MAX_QTY_PER_ITEM) }]
    save(next)
  }, [])

  const setQuantity = useCallback((variantId: string, quantity: number) => {
    const current = load()
    const next =
      quantity <= 0
        ? current.filter((l) => l.variantId !== variantId)
        : current.map((l) =>
            l.variantId === variantId ? { ...l, quantity: Math.min(quantity, MERCH_MAX_QTY_PER_ITEM) } : l
          )
    save(next)
  }, [])

  const setFulfillment = useCallback((variantId: string, fulfillment: MerchFulfillmentMethod) => {
    save(load().map((l) => (l.variantId === variantId ? { ...l, fulfillment } : l)))
  }, [])

  const remove = useCallback((variantId: string) => setQuantity(variantId, 0), [setQuantity])
  const clear = useCallback(() => save(EMPTY), [])

  const summary = useMemo(
    () => ({
      count: lines.reduce((sum, l) => sum + l.quantity, 0),
      subtotal: lines.reduce((sum, l) => sum + l.quantity * l.price, 0),
    }),
    [lines]
  )

  return { lines, ...summary, add, setQuantity, setFulfillment, remove, clear }
}
