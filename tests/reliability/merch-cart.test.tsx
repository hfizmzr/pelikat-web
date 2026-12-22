// Covers: FR-69–FR-73 (UC16 merch store: browse, cart, checkout args, confirmation, history), NFR10 — runner storefront/cart

import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor, act, renderHook } from '@testing-library/react'

/**
 * Runner merch marketplace + cart (FR-69/FR-70/FR-72, Track 3 / migration 098):
 *  - FR-69: getMarketplaceData (every signed-in runner sees the open products
 *    of every active organizer, filtered by seller / event / fulfilment, each
 *    with its order deadline) and the Storefront grid + filters.
 *  - FR-70: one global useMerchCart (1–10 cap, localStorage, organizer and
 *    fulfilment fields) and the checkout: one card per order the RPC will
 *    create, pickup/delivery choice, delivery address, and the submit path —
 *    startMerchCheckout → merch_checkout RPC with variant/quantity/fulfilment
 *    lines and NO client price (pricing is server-side).
 *  - FR-72: checkout status page (one payment, many orders) and the
 *    fulfilment-aware order page.
 *
 * Supabase/auth are mocked in-file (same pattern as repc-checkin.test.ts);
 * Checkout renders the REAL startMerchCheckout server action.
 */

const h = vi.hoisted(() => ({
  user: null as Record<string, unknown> | null,
  tables: {} as Record<
    string,
    { rows?: unknown[]; rowsFor?: (q: { select?: string; eqs: unknown[][] }) => unknown[]; error?: { message: string } | null }
  >,
  queries: [] as { table: string; eqs: unknown[][]; ins: unknown[][]; gts: unknown[][]; select?: string }[],
  rpcCalls: [] as { name: string; args: Record<string, unknown> }[],
  rpcData: null as unknown,
  rpcByName: {} as Record<string, unknown>,
  rpcError: null as { message: string } | null,
  searchParams: '' as string,
  djangoBody: null as Record<string, unknown> | null,
  djangoRejects: false as boolean,
  routerPush: [] as string[],
}))

function makeClient() {
  const table = (name: string) => h.tables[name] ?? {}
  const resolveSelect = (name: string, q: { select?: string; eqs: unknown[][] }) => ({
    data: (table(name).rowsFor?.(q) ?? table(name).rows ?? null) as unknown,
    error: table(name).error ?? null,
  })

  const makeBuilder = (name: string) => {
    const q = {
      table: name,
      select: undefined as string | undefined,
      eqs: [] as unknown[][],
      ins: [] as unknown[][],
      gts: [] as unknown[][],
    }
    const b: Record<string, unknown> = {
      select: (cols: string) => {
        q.select = cols
        return b
      },
      eq: (col: unknown, val: unknown) => {
        q.eqs.push([col, val])
        return b
      },
      in: (col: unknown, vals: unknown) => {
        q.ins.push([col, vals])
        return b
      },
      gt: (col: unknown, val: unknown) => {
        q.gts.push([col, val])
        return b
      },
      not: () => b,
      neq: () => b,
      is: () => b,
      limit: () => b,
      order: () => b,
      then: (res: (v: unknown) => void, rej: (v: unknown) => void) => {
        h.queries.push(q)
        return Promise.resolve(resolveSelect(name, q)).then(res, rej)
      },
      single: async () => {
        h.queries.push(q)
        return { data: (table(name).rows?.[0] as unknown) ?? null, error: table(name).error ?? null }
      },
      maybeSingle: async () => {
        h.queries.push(q)
        return { data: (table(name).rows?.[0] as unknown) ?? null, error: table(name).error ?? null }
      },
    }
    return b
  }

  return {
    auth: { getUser: async () => ({ data: { user: h.user } }) },
    rpc: async (name: string, args: Record<string, unknown>) => {
      h.rpcCalls.push({ name, args })
      if (name in h.rpcByName) return { data: h.rpcByName[name], error: null }
      return { data: h.rpcData, error: h.rpcError }
    },
    from: (name: string) => makeBuilder(name),
  }
}

const storeUser = { id: 'user-1', email: 'runner@pelikat.my', app_metadata: { role: 'runner' } }

vi.mock('@/lib/auth/requireUser', () => ({
  requireAuth: async () => ({ supabase: makeClient(), user: h.user ?? storeUser }),
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => makeClient(),
}))

// Checkout re-reads the cart's products with the browser client
vi.mock('@/lib/supabase/client', () => ({
  createClient: () => makeClient(),
}))

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: (path: string) => {
      h.routerPush.push(path)
    },
    replace: vi.fn(),
    back: vi.fn(),
    refresh: vi.fn(),
  }),
  usePathname: () => '/runner/merch',
  useSearchParams: () => new URLSearchParams(h.searchParams),
  notFound: () => {
    throw new Error('NOT_FOUND')
  },
}))

vi.mock('@/lib/django', () => ({
  DjangoApiError: class MockDjangoApiError extends Error {
    readonly status: number
    constructor(message: string, errors?: unknown, status?: number) {
      super(message)
      this.name = 'DjangoApiError'
      this.errors = errors
      this.status = status ?? 0
    }
  },
  fetchDjangoApi: async (_endpoint: string, init?: { body?: string }) => {
    if (h.djangoRejects) throw new Error('gateway down')
    h.djangoBody = JSON.parse(init?.body ?? '{}')
    return { checkout_url: 'https://pay.hitpay.pelikat.test/merch' }
  },
}))

// the order/checkout pages mount the pending-payment poll; stub it out (it
// has its own dedicated test in merch-order-status-polling.test.tsx)
vi.mock('@/components/merch/store/pending-order-actions', () => ({
  PendingOrderActions: (props: { kind: string; id: string }) => (
    <div data-testid="pending-actions">
      {props.kind}:{props.id}
    </div>
  ),
}))

// Radix Select needs pointer APIs jsdom lacks: swap in a native <select>
// that keeps the same value / onValueChange contract and the trigger's
// id + aria-label, so label queries and change events still work.
vi.mock('@/components/ui/select', async () => {
  const React = await import('react')
  type Props = { children?: React.ReactNode; [key: string]: unknown }
  const SelectTrigger: React.FC<Props> = () => null
  const SelectValue = () => null
  const SelectContent = ({ children }: Props) => <>{children}</>
  const SelectItem = ({ value, children, disabled }: Props) => (
    <option value={value as string} disabled={disabled as boolean}>
      {children}
    </option>
  )
  const Select = ({ value, onValueChange, children }: Props) => {
    const parts = React.Children.toArray(children) as React.ReactElement<Props>[]
    const trigger = parts.find((c) => c.type === SelectTrigger)?.props ?? {}
    return (
      <select
        id={trigger.id as string}
        aria-label={trigger['aria-label'] as string}
        value={(value as string) ?? ''}
        onChange={(e) => (onValueChange as (v: string) => void)(e.target.value)}
      >
        <option value="" />
        {parts.filter((c) => c.type !== SelectTrigger)}
      </select>
    )
  }
  return { Select, SelectTrigger, SelectValue, SelectContent, SelectItem }
})

import { MERCH_CART_STORAGE_KEY, resetMerchCartCache, useMerchCart } from '@/components/merch/store/use-merch-cart'
import { Storefront } from '@/components/merch/store/storefront'
import { Checkout } from '@/components/merch/store/checkout'
import { getMarketplaceData } from '@/components/merch/store/queries'
import { MERCH_MAX_QTY_PER_ITEM } from '@/lib/merch'

const FUTURE = '2100-01-01T15:59:59.000Z'
const PAST = '2020-01-01T15:59:59.000Z'

const cartLine = (over: Record<string, unknown> = {}) => ({
  variantId: 'v1',
  productId: 'p1',
  name: 'Finisher Tee',
  variantLabel: 'M',
  price: 10,
  imagePath: null,
  quantity: 1,
  organizerId: 'org-1',
  eventId: 'evt-1',
  fulfillmentMode: 'pickup',
  deliveryFee: 0,
  orderDeadline: FUTURE,
  ...over,
})

const storeEvent = { id: 'evt-1', name: 'Pelikat Run 2026', event_date: '2100-01-01', location: 'Dataran Pelikat' }

const product = (over: Record<string, unknown> = {}) => ({
  id: 'p1',
  name: 'Finisher Tee',
  description: null,
  price: 19.5,
  image_path: null,
  low_stock_threshold: 5,
  organizer_id: 'org-1',
  event_id: 'evt-1',
  order_deadline: FUTURE,
  fulfillment_mode: 'pickup',
  delivery_fee: 0,
  delivery_notes: null,
  events: storeEvent,
  merch_variants: [
    { id: 'v1', size: 'M', color: null, stock: 3 },
    { id: 'v2', size: null, color: null, stock: 0 },
  ],
  ...over,
})

const marketplace = (over: Record<string, unknown> = {}) => ({
  products: [product()],
  sellers: [
    { id: 'org-1', name: 'Pelikat Org' },
    { id: 'org-2', name: 'Trail Club' },
  ],
  events: [{ id: 'evt-1', name: 'Pelikat Run 2026', event_date: '2100-01-01' }],
  sellerNames: { 'org-1': 'Pelikat Org', 'org-2': 'Trail Club' },
  ...over,
})

const checkoutData = (over: Record<string, unknown> = {}) => ({
  sellerNames: { 'org-1': 'Pelikat Org', 'org-2': 'Trail Club' },
  lastAddress: null,
  ...over,
})

const ADDRESS = {
  recipient_name: 'Run Runner',
  phone: '012-345 6789',
  line1: '1 Jalan Larian',
  postcode: '50450',
  city: 'Kuala Lumpur',
  state: 'WP Kuala Lumpur',
}

const seedCart = (lines: Record<string, unknown>[]) => {
  window.localStorage.setItem(MERCH_CART_STORAGE_KEY, JSON.stringify(lines))
  resetMerchCartCache()
}

const readCart = () => JSON.parse(window.localStorage.getItem(MERCH_CART_STORAGE_KEY) ?? '[]')

beforeEach(() => {
  h.user = storeUser
  h.tables = {}
  h.queries = []
  h.rpcCalls = []
  h.rpcData = null
  h.rpcByName = {}
  h.rpcError = null
  h.djangoBody = null
  h.djangoRejects = false
  h.routerPush = []
  h.searchParams = ''
  window.localStorage.clear()
  resetMerchCartCache()
})

afterEach(() => cleanup())

describe('FR-70: useMerchCart — one marketplace cart with the 1–10 quantity cap', () => {
  const hook = () => renderHook(() => useMerchCart())

  it('merges repeat adds of the same variant, capped at 10', () => {
    const cart = hook()
    act(() => cart.result.current.add(cartLine({ quantity: 2 }) as never))
    expect(cart.result.current.lines).toHaveLength(1)
    act(() => cart.result.current.add(cartLine({ quantity: 9 }) as never))
    expect(cart.result.current.lines[0].quantity).toBe(MERCH_MAX_QTY_PER_ITEM)
    expect(cart.result.current.count).toBe(10)
    expect(cart.result.current.subtotal).toBe(100)
  })

  it('holds lines from several organizers and events in one cart', () => {
    const cart = hook()
    act(() => cart.result.current.add(cartLine() as never))
    act(() =>
      cart.result.current.add(
        cartLine({ variantId: 'v9', productId: 'p9', organizerId: 'org-2', eventId: null, fulfillmentMode: 'delivery' }) as never
      )
    )
    expect(cart.result.current.lines.map((l) => l.organizerId)).toEqual(['org-1', 'org-2'])
    expect(readCart()).toHaveLength(2)
  })

  it('clamps a fresh add over the cap instead of accepting it', () => {
    const cart = hook()
    act(() => cart.result.current.add(cartLine({ quantity: 15 }) as never))
    expect(cart.result.current.lines[0].quantity).toBe(MERCH_MAX_QTY_PER_ITEM)
  })

  it('setQuantity updates within bounds, clamps over 10 and removes at 0', () => {
    const cart = hook()
    act(() => cart.result.current.add(cartLine() as never))
    act(() => cart.result.current.setQuantity('v1', 3))
    expect(cart.result.current.lines[0].quantity).toBe(3)
    act(() => cart.result.current.setQuantity('v1', 99))
    expect(cart.result.current.lines[0].quantity).toBe(10)
    act(() => cart.result.current.setQuantity('v1', 0))
    expect(cart.result.current.lines).toHaveLength(0)
  })

  it('setFulfillment records the pickup/delivery choice and a re-add keeps it', () => {
    const cart = hook()
    act(() => cart.result.current.add(cartLine({ fulfillmentMode: 'both' }) as never))
    act(() => cart.result.current.setFulfillment('v1', 'delivery'))
    expect(cart.result.current.lines[0].fulfillment).toBe('delivery')
    act(() => cart.result.current.add(cartLine({ fulfillmentMode: 'both' }) as never))
    expect(cart.result.current.lines[0]).toMatchObject({ fulfillment: 'delivery', quantity: 2 })
  })

  it('remove() drops the line and clear() empties the persisted cart', () => {
    const cart = hook()
    act(() => cart.result.current.add(cartLine() as never))
    act(() => cart.result.current.add(cartLine({ variantId: 'v2' }) as never))
    act(() => cart.result.current.remove('v1'))
    expect(cart.result.current.lines.map((l) => l.variantId)).toEqual(['v2'])
    act(() => cart.result.current.clear())
    expect(cart.result.current.lines).toEqual([])
    expect(window.localStorage.getItem(MERCH_CART_STORAGE_KEY)).toBeNull()
  })

  it('persists in localStorage and survives a remount', () => {
    const cart = hook()
    act(() => cart.result.current.add(cartLine({ quantity: 2 }) as never))
    expect(readCart()).toEqual([cartLine({ quantity: 2 })])

    resetMerchCartCache()
    const remounted = hook()
    expect(remounted.result.current.count).toBe(2)
  })

  it('drops saved lines that miss the 098 fields (pre-098 per-event carts)', () => {
    seedCart([{ variantId: 'old', productId: 'p', name: 'Old', price: 5, quantity: 1 }, cartLine()])
    const cart = hook()
    expect(cart.result.current.lines.map((l) => l.variantId)).toEqual(['v1'])
  })

  it('syncs with another tab via the storage event', () => {
    seedCart([cartLine({ quantity: 1 })])
    const cart = hook()
    expect(cart.result.current.count).toBe(1)

    act(() => {
      window.localStorage.setItem(MERCH_CART_STORAGE_KEY, JSON.stringify([cartLine({ variantId: 'v2', quantity: 3 })]))
      window.dispatchEvent(new StorageEvent('storage', { key: MERCH_CART_STORAGE_KEY }))
    })
    expect(cart.result.current.lines[0]).toMatchObject({ variantId: 'v2', quantity: 3 })
  })
})

describe('FR-69: getMarketplaceData — open products of every organizer', () => {
  it('lists active products still before their deadline, with seller names and events', async () => {
    h.tables = {
      merch_products: {
        rows: [
          product({ merch_variants: [{ id: 'v2', size: 'L', color: null, stock: 1 }, { id: 'v1', size: 'M', color: null, stock: 3 }] }),
          product({ id: 'p2', name: 'Store Tote', event_id: null, events: null, fulfillment_mode: 'delivery', delivery_fee: '8.00', organizer_id: 'org-2' }),
        ],
      },
    }
    h.rpcByName = {
      merch_marketplace_sellers: [
        { organizer_id: 'org-1', organizer_name: 'Pelikat Org' },
        { organizer_id: 'org-2', organizer_name: 'Trail Club' },
      ],
    }

    const data = await getMarketplaceData(makeClient() as never)

    expect(data.products).toHaveLength(2)
    expect(data.products[0].merch_variants.map((v) => v.id)).toEqual(['v1', 'v2']) // canonical sort
    expect(data.products[1].delivery_fee).toBe(8) // numeric string coerced
    expect(data.sellerNames).toEqual({ 'org-1': 'Pelikat Org', 'org-2': 'Trail Club' })
    expect(data.events).toEqual([{ id: 'evt-1', name: 'Pelikat Run 2026', event_date: '2100-01-01' }])

    const q = h.queries.find((x) => x.table === 'merch_products')!
    expect(q.eqs).toEqual([['is_active', true]])
    expect(q.gts[0][0]).toBe('order_deadline')
    // no registration lookups: the marketplace is open to every runner
    expect(h.queries.some((x) => x.table === 'registrations')).toBe(false)
  })

  it('applies seller, event and fulfilment filters', async () => {
    h.tables = { merch_products: { rows: [] } }
    await getMarketplaceData(makeClient() as never, { organizer: 'org-2', event: 'evt-1', fulfillment: 'delivery' })

    const q = h.queries.find((x) => x.table === 'merch_products' && x.select?.includes('order_deadline'))!
    expect(q.eqs).toEqual([
      ['is_active', true],
      ['organizer_id', 'org-2'],
      ['event_id', 'evt-1'],
    ])
    expect(q.ins).toEqual([['fulfillment_mode', ['delivery', 'both']]])
  })
})

describe('FR-69: event filter options while an event is selected', () => {
  const evt1 = { id: 'evt-1', name: 'Pelikat Run 2026', event_date: '2100-01-01' }
  const evt2 = { id: 'evt-2', name: 'Trail Run 2027', event_date: '2099-01-01' }
  // Product query honours the event filter; the options query has none.
  const openProducts = (all: ReturnType<typeof product>[]) => ({
    rowsFor: (q: { eqs: unknown[][] }) => {
      const event = q.eqs.find(([col]) => col === 'event_id')?.[1]
      return event ? all.filter((p) => (p as { event_id: string }).event_id === event) : all
    },
  })

  it('keeps the other events in the list, so the runner can switch directly', async () => {
    h.tables = {
      merch_products: openProducts([product(), product({ id: 'p2', event_id: 'evt-2', events: evt2 })]),
    }
    const data = await getMarketplaceData(makeClient() as never, { event: 'evt-1', organizer: 'org-1' })

    expect(data.products.map((p) => p.event_id)).toEqual(['evt-1'])
    expect(data.events).toEqual([evt2, evt1]) // by date
    const options = h.queries.find((q) => q.table === 'merch_products' && !q.select?.includes('order_deadline'))!
    expect(options.eqs).toEqual([['is_active', true], ['organizer_id', 'org-1']])
    expect(options.gts[0][0]).toBe('order_deadline')
    expect(h.queries.some((q) => q.table === 'events')).toBe(false)
  })

  it('looks the event up when it has no open merch, so the filter is never blank', async () => {
    h.tables = { merch_products: openProducts([product()]), events: { rows: [evt2] } }
    const data = await getMarketplaceData(makeClient() as never, { event: 'evt-2' })

    expect(data.products).toEqual([])
    expect(data.events).toContainEqual(evt2)
    expect(h.queries.find((q) => q.table === 'events')?.eqs).toEqual([['id', 'evt-2']])

    render(<Storefront data={data} filters={{ event: 'evt-2' }} />)
    expect(screen.getByLabelText('Event')).toHaveDisplayValue('Trail Run 2027')
    expect(screen.getByText('Nothing matches these filters')).toBeInTheDocument()
  })

  it('names a filter it cannot resolve instead of showing an empty box', async () => {
    h.tables = { merch_products: { rows: [] }, events: { rows: [] } }
    const data = await getMarketplaceData(makeClient() as never, { event: 'gone', organizer: 'gone-too' })
    expect(data.events).toEqual([])

    render(<Storefront data={data} filters={{ event: 'gone', organizer: 'gone-too' }} />)
    expect(screen.getByLabelText('Event')).toHaveDisplayValue('Event not available')
    expect(screen.getByLabelText('Seller')).toHaveDisplayValue('Seller not available')
  })
})

describe('FR-69: Storefront — marketplace grid, filters and the cart bar', () => {
  it('lists products with seller, price, deadline, low-stock and sold-out badges', () => {
    const soldOut = product({ id: 'p2', name: 'Cap', organizer_id: 'org-2', merch_variants: [{ id: 'v9', size: null, color: null, stock: 0 }] })
    render(<Storefront data={marketplace({ products: [product(), soldOut] }) as never} filters={{}} />)
    expect(screen.getAllByText('Finisher Tee').length).toBeGreaterThan(0)
    expect(screen.getAllByText('RM 19.50').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Pelikat Org').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Trail Club').length).toBeGreaterThan(0)
    expect(screen.getAllByText(/Order by/).length).toBe(2)
    expect(screen.getAllByText('Pickup at REPC').length).toBeGreaterThan(0)
    expect(screen.getByText('Few left')).toBeInTheDocument()
    expect(screen.getByText('Sold out')).toBeInTheDocument()
  })

  it('shows "Closes in" for products closing within 48 hours', () => {
    const soon = new Date(Date.now() + 5 * 60 * 60 * 1000).toISOString()
    render(<Storefront data={marketplace({ products: [product({ order_deadline: soon })] }) as never} filters={{}} />)
    expect(screen.getByText(/Closes in [45]h/)).toBeInTheDocument()
  })

  it('distinguishes an empty marketplace from an empty filter result', () => {
    render(<Storefront data={marketplace({ products: [] }) as never} filters={{}} />)
    expect(screen.getByText('No merch on sale right now')).toBeInTheDocument()
    cleanup()
    render(<Storefront data={marketplace({ products: [] }) as never} filters={{ organizer: 'org-2' }} />)
    expect(screen.getByText('Nothing matches these filters')).toBeInTheDocument()
  })

  it('filter changes update the URL, keeping the other filters', () => {
    h.searchParams = 'event=evt-1'
    render(<Storefront data={marketplace() as never} filters={{ event: 'evt-1' }} />)
    fireEvent.change(screen.getByLabelText('Seller'), { target: { value: 'org-2' } })
    expect(h.routerPush).toEqual(['/runner/merch?event=evt-1&organizer=org-2'])

    fireEvent.change(screen.getByLabelText('Event'), { target: { value: '' } })
    expect(h.routerPush.at(-1)).toBe('/runner/merch')
  })

  it('shows the cart bar with count + subtotal, linking to the global checkout', () => {
    seedCart([cartLine({ quantity: 2, price: 19.5 }), cartLine({ variantId: 'v2', quantity: 1, price: 12, organizerId: 'org-2' })])
    render(<Storefront data={marketplace() as never} filters={{}} />)

    expect(screen.getByText('3 items')).toBeInTheDocument()
    const checkoutLink = screen.getByRole('link', { name: /RM 51.00/i })
    expect(checkoutLink).toHaveAttribute('href', '/runner/merch/checkout')
  })

  it('product sheet: shows seller + fulfilment, and respects per-variant stock when adding', () => {
    seedCart([cartLine({ quantity: 3 })]) // all 3 of v1 already in the cart
    render(
      <Storefront
        data={marketplace({ products: [product({ fulfillment_mode: 'both', delivery_fee: 8, delivery_notes: 'Peninsular only' })] }) as never}
        filters={{}}
      />
    )

    fireEvent.click(screen.getAllByRole('button', { name: /Finisher Tee/i })[0])
    expect(screen.getByText('Sold by Pelikat Org')).toBeInTheDocument()
    expect(screen.getByText(/Pickup at REPC for Pelikat Run 2026/)).toBeInTheDocument()
    expect(screen.getByText(/RM 8.00 per order · Peninsular only/)).toBeInTheDocument()
    // v1 is at its limit, v2 is sold out → nothing can be added
    expect(screen.getByRole('button', { name: 'Limit reached' })).toBeDisabled()
  })

  it('product sheet: adding to the cart stores the organizer, event, fulfilment and deadline', () => {
    render(<Storefront data={marketplace() as never} filters={{}} />)

    fireEvent.click(screen.getAllByRole('button', { name: /Finisher Tee/i })[0])
    fireEvent.click(screen.getByRole('button', { name: /^M$/ }))
    fireEvent.click(screen.getByRole('button', { name: /Add to cart · RM 19.50/i }))

    expect(readCart()).toEqual([cartLine({ variantId: 'v1', quantity: 1, price: 19.5 })])
  })
})

describe('FR-70: Checkout — grouped orders, fulfilment, address and server-side pricing', () => {
  const renderCheckout = async (over: Record<string, unknown> = {}) => {
    render(<Checkout data={checkoutData(over) as never} />)
    await waitFor(() => expect(screen.queryByText('Checking your cart…')).toBeNull())
  }

  it('renders the cart repriced from live products, with the 15-minute reservation note', async () => {
    h.tables = { merch_products: { rows: [product()] } }
    seedCart([cartLine({ quantity: 2, price: 10 })]) // saved cart says RM 20…
    await renderCheckout()

    // …but checkout re-prices from the current product (RM 19.50 × 2)
    expect(screen.getAllByText('RM 39.00').length).toBeGreaterThanOrEqual(2)
    expect(screen.getByText('Items are held for 15 minutes while you pay.')).toBeInTheDocument()
    expect(screen.getByText(/Pickup at REPC · Pelikat Run 2026/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Proceed to payment/i })).not.toBeDisabled()
    // only the cart's products are fetched, and only active ones
    const q = h.queries.find((x) => x.table === 'merch_products')!
    expect(q.ins).toEqual([['id', ['p1']]])
    expect(q.eqs).toEqual([['is_active', true]])
  })

  it('blocks payment for an item whose order deadline has passed', async () => {
    h.tables = { merch_products: { rows: [product({ order_deadline: PAST })] } }
    seedCart([cartLine({ quantity: 1 })])
    await renderCheckout()

    expect(screen.getByText(/Orders closed on/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Proceed to payment/i })).toBeDisabled()
  })

  it('flags items that are gone or over stock', async () => {
    h.tables = { merch_products: { rows: [product()] } }
    seedCart([cartLine({ quantity: 5 }), cartLine({ variantId: 'ghost', productId: 'p-gone' })])
    await renderCheckout()

    expect(screen.getByText('No longer available')).toBeInTheDocument()
    expect(screen.getByText(/Only 3 left/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Proceed to payment/i })).toBeDisabled()
  })

  it('one card per seller, one payment: totals include one delivery fee per delivery order', async () => {
    h.tables = {
      merch_products: {
        rows: [
          product(),
          product({
            id: 'p2', name: 'Store Tote', organizer_id: 'org-2', event_id: null, events: null,
            fulfillment_mode: 'delivery', delivery_fee: 8, price: 30,
            merch_variants: [{ id: 'v3', size: null, color: null, stock: 10 }],
          }),
          product({
            id: 'p3', name: 'Bottle', organizer_id: 'org-2', event_id: null, events: null,
            fulfillment_mode: 'delivery', delivery_fee: 5, price: 15,
            merch_variants: [{ id: 'v4', size: null, color: null, stock: 10 }],
          }),
        ],
      },
    }
    seedCart([
      cartLine({ quantity: 2 }),
      cartLine({ variantId: 'v3', productId: 'p2', organizerId: 'org-2', eventId: null, fulfillmentMode: 'delivery' }),
      cartLine({ variantId: 'v4', productId: 'p3', organizerId: 'org-2', eventId: null, fulfillmentMode: 'delivery' }),
    ])
    await renderCheckout({ lastAddress: ADDRESS })

    expect(screen.getByText('Pelikat Org')).toBeInTheDocument()
    expect(screen.getByText('Trail Club')).toBeInTheDocument()
    expect(screen.getByText('One payment · 2 orders, one per seller')).toBeInTheDocument()
    // the highest fee (RM 8) once, not RM 8 + RM 5
    expect(screen.getByText('RM 8.00')).toBeInTheDocument()
    // 39 + (30 + 15 + 8) = 92
    expect(screen.getByText('RM 92.00')).toBeInTheDocument()
    expect(screen.getByText(/Delivery is handled directly by the organizer/)).toBeInTheDocument()
    // the last delivery address is prefilled
    expect(screen.getByLabelText('Address line 1')).toHaveValue('1 Jalan Larian')
    expect(screen.getByRole('button', { name: /Proceed to payment/i })).not.toBeDisabled()
  })

  it('asks for pickup or delivery, then the address, before payment', async () => {
    h.tables = { merch_products: { rows: [product({ fulfillment_mode: 'both', delivery_fee: 6 })] } }
    h.rpcData = [{ checkout_id: 'chk-1', checkout_number: 'PC-000001', total_amount: 999, order_count: 1 }]
    seedCart([cartLine({ quantity: 2, price: 10, fulfillmentMode: 'both' })])
    await renderCheckout()

    const pay = screen.getByRole('button', { name: /Proceed to payment/i })
    expect(screen.getByText('Choose pickup or delivery for every item to continue.')).toBeInTheDocument()
    expect(pay).toBeDisabled()

    fireEvent.click(screen.getByRole('radio', { name: 'Delivery' }))
    expect(screen.getByText('Delivery address')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Proceed to payment/i })).toBeDisabled()

    fireEvent.change(screen.getByLabelText('Recipient name'), { target: { value: ADDRESS.recipient_name } })
    fireEvent.change(screen.getByLabelText('Phone'), { target: { value: ADDRESS.phone } })
    fireEvent.change(screen.getByLabelText('Address line 1'), { target: { value: ADDRESS.line1 } })
    fireEvent.change(screen.getByLabelText('Postcode'), { target: { value: ADDRESS.postcode } })
    fireEvent.change(screen.getByLabelText('City'), { target: { value: ADDRESS.city } })
    fireEvent.change(screen.getByLabelText('State'), { target: { value: ADDRESS.state } })

    // 39 + 6 delivery
    expect(screen.getAllByText('RM 45.00').length).toBeGreaterThan(0)
    fireEvent.click(screen.getByRole('button', { name: /Proceed to payment/i }))
    await waitFor(() => expect(h.rpcCalls.some((c) => c.name === 'merch_checkout')).toBe(true))

    const call = h.rpcCalls.find((c) => c.name === 'merch_checkout')!
    expect(call.args).toEqual({
      p_items: [{ variant_id: 'v1', quantity: 2, fulfillment: 'delivery' }],
      p_payment_method: 'fpx',
      p_shipping_address: { ...ADDRESS, line2: '' },
    })
    // no client-side price ever reaches the RPC — the DB prices the order
    expect(JSON.stringify(call.args.p_items)).not.toMatch(/price|amount|total/i)
    // Django /payments/create gets the SERVER total (999) for the whole checkout
    await waitFor(() => expect(h.djangoBody).not.toBeNull())
    expect(h.djangoBody).toMatchObject({ order_type: 'merch_checkout', merch_checkout_id: 'chk-1', amount: 999 })
  })

  it('clears the cart and routes to the reserved checkout when payment init fails', async () => {
    h.tables = { merch_products: { rows: [product()] } }
    h.rpcData = [{ checkout_id: 'chk-1', checkout_number: 'PC-000001', total_amount: 20, order_count: 1 }]
    h.djangoRejects = true
    seedCart([cartLine({ quantity: 2 })])
    await renderCheckout()

    fireEvent.click(screen.getByRole('button', { name: /Proceed to payment/i }))
    await waitFor(() => expect(h.routerPush).toEqual(['/runner/merch/checkouts/chk-1']))

    expect(window.localStorage.getItem(MERCH_CART_STORAGE_KEY)).toBeNull()
    expect(screen.getByText('Your cart is empty')).toBeInTheDocument()
  })

  it('shows the empty state for an empty cart', async () => {
    await renderCheckout()
    expect(screen.getByText('Your cart is empty')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Browse merch' })).toHaveAttribute('href', '/runner/merch')
  })
})

const orderRow = (over: Record<string, unknown> = {}) => ({
  id: 'ord-1',
  order_number: 'MO-1001',
  status: 'ready',
  total_amount: '55.00',
  created_at: '2026-01-01T10:00:00Z',
  expires_at: null,
  paid_at: null,
  ready_at: null,
  collected_at: null,
  cancelled_at: null,
  cancel_reason: null,
  payment_method: 'fpx',
  payment_ref: null,
  event_id: 'evt-1',
  organizer_id: 'org-1',
  checkout_id: null,
  fulfillment_method: 'pickup',
  shipping_address: null,
  delivery_fee: '0.00',
  courier_name: null,
  tracking_number: null,
  shipped_at: null,
  delivered_at: null,
  events: { id: 'evt-1', name: 'Pelikat Run 2026', event_date: '2100-01-01', location: null },
  merch_order_items: [{ id: 'i1', quantity: 2, unit_price: 27.5, product_name: 'Finisher Tee', variant_label: 'M' }],
  ...over,
})

describe('FR-69: /runner/merch — the marketplace page', () => {
  it('renders every open product without a registration gate', async () => {
    h.tables = {
      runner_profiles: { rows: [{ id: 'r1' }] },
      merch_products: { rows: [product(), product({ id: 'p2', name: 'Store Tote', organizer_id: 'org-2', event_id: null, events: null, fulfillment_mode: 'delivery' })] },
      merch_orders: { rows: [] },
    }
    h.rpcByName = { merch_marketplace_sellers: [{ organizer_id: 'org-2', organizer_name: 'Trail Club' }] }

    const Page = (await import('@/app/runner/merch/page')).default
    render(await Page({ searchParams: Promise.resolve({ fulfillment: 'delivery', organizer: 'not-a-uuid' }) }))

    expect(screen.getAllByText('Finisher Tee').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Store Tote').length).toBeGreaterThan(0)
    expect(screen.getByRole('link', { name: 'My merch orders' })).toHaveAttribute('href', '/runner/merch/orders')
    // a malformed filter id is ignored, a valid fulfilment filter is applied
    const q = h.queries.find((x) => x.table === 'merch_products')!
    expect(q.eqs).toEqual([['is_active', true]])
    expect(q.ins).toEqual([['fulfillment_mode', ['delivery', 'both']]])
  })
})

describe('FR-73: /runner/merch/orders — order history', () => {
  it('groups active vs past orders and shows the order number, method + items', async () => {
    h.tables = {
      runner_profiles: { rows: [{ id: 'r1' }] },
      merch_orders: {
        rows: [
          orderRow(),
          orderRow({ id: 'ord-3', order_number: 'MO-1003', status: 'shipped', fulfillment_method: 'delivery', event_id: null, events: null }),
          orderRow({ id: 'ord-2', order_number: 'MO-1002', status: 'cancelled', cancel_reason: 'expired', merch_order_items: [] }),
        ],
      },
    }

    const Page = (await import('@/app/runner/merch/orders/page')).default
    render(await Page())

    expect(screen.getByText('MO-1001')).toBeInTheDocument()
    expect(screen.getByText('MO-1003')).toBeInTheDocument()
    expect(screen.getByText('MO-1002')).toBeInTheDocument()
    expect(screen.getByText('Past orders')).toBeInTheDocument()
    expect(screen.getAllByText('2 items · Finisher Tee').length).toBeGreaterThan(0)
    expect(screen.getByText(/^Delivery ·/)).toBeInTheDocument()
    expect(screen.getAllByText('RM 55.00').length).toBeGreaterThan(0)
    expect(screen.getByRole('link', { name: /MO-1003/ })).toHaveAttribute('href', '/runner/merch/orders/ord-3')
  })

  it('shows the empty state when the runner has no orders', async () => {
    h.tables = { runner_profiles: { rows: [{ id: 'r1' }] }, merch_orders: { rows: [] } }

    const Page = (await import('@/app/runner/merch/orders/page')).default
    render(await Page())

    expect(screen.getByText('No orders yet')).toBeInTheDocument()
  })
})

describe('FR-72: /runner/merch/checkouts/[checkoutId] — one payment, many orders', () => {
  const checkoutRow = (over: Record<string, unknown> = {}) => ({
    id: 'chk-1',
    checkout_number: 'PC-000001',
    status: 'paid',
    total_amount: '113.00',
    payment_method: 'fpx',
    payment_ref: 'HP-9',
    expires_at: null,
    paid_at: '2026-01-01T10:05:00Z',
    cancelled_at: null,
    cancel_reason: null,
    created_at: '2026-01-01T10:00:00Z',
    ...over,
  })

  const mount = async (checkout: Record<string, unknown> | null, orders: Record<string, unknown>[] = []) => {
    h.tables = {
      merch_checkouts: { rows: checkout ? [checkout] : [] },
      merch_orders: { rows: orders },
    }
    h.rpcByName = {
      merch_marketplace_sellers: [
        { organizer_id: 'org-1', organizer_name: 'Pelikat Org' },
        { organizer_id: 'org-2', organizer_name: 'Trail Club' },
      ],
    }
    const Page = (await import('@/app/runner/merch/checkouts/[checkoutId]/page')).default
    return render(await Page({ params: Promise.resolve({ checkoutId: 'chk-1' }) }))
  }

  it('confirms a paid checkout and lists each seller order', async () => {
    await mount(checkoutRow(), [
      orderRow({ checkout_id: 'chk-1', status: 'confirmed' }),
      orderRow({ id: 'ord-2', order_number: 'MO-1002', checkout_id: 'chk-1', status: 'confirmed', organizer_id: 'org-2', fulfillment_method: 'delivery', event_id: null, events: null, total_amount: '58.00' }),
    ])

    expect(screen.getByText('Payment successful')).toBeInTheDocument()
    expect(screen.getByText(/Your 2 orders are confirmed/)).toBeInTheDocument()
    expect(screen.getByText('Pelikat Org')).toBeInTheDocument()
    expect(screen.getByText('Trail Club')).toBeInTheDocument()
    expect(screen.getByText('HP-9')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /MO-1002/ })).toHaveAttribute('href', '/runner/merch/orders/ord-2')
    // orders are read by checkout id
    expect(h.queries.find((q) => q.table === 'merch_orders')?.eqs).toEqual([['checkout_id', 'chk-1']])
  })

  it('offers pay/cancel for the whole checkout while pending', async () => {
    await mount(checkoutRow({ status: 'pending', paid_at: null, payment_ref: null }), [orderRow({ status: 'pending', checkout_id: 'chk-1' })])
    expect(screen.getByText(/One payment of RM 113.00 covers this order/)).toBeInTheDocument()
    expect(screen.getByTestId('pending-actions')).toHaveTextContent('checkout:chk-1')
  })

  it('explains a replaced checkout', async () => {
    await mount(checkoutRow({ status: 'cancelled', cancel_reason: 'replaced', paid_at: null }))
    expect(screen.getByText('Replaced by a newer checkout.')).toBeInTheDocument()
  })

  it('404s a checkout the runner cannot see', async () => {
    await expect(mount(null)).rejects.toThrow(/NOT_FOUND/)
  })
})

describe('FR-72: /runner/merch/orders/[orderId] — confirmation + order number', () => {
  const baseOrder = orderRow({
    status: 'confirmed',
    paid_at: '2026-01-01T10:05:00Z',
    payment_ref: 'HP-123',
    events: { id: 'evt-1', name: 'Pelikat Run 2026', event_date: '2100-01-01', location: 'Dataran Pelikat' },
  })

  const mount = async (
    order: Record<string, unknown> | null,
    paid?: string,
    hasRegistration = true
  ) => {
    h.tables = {
      merch_orders: { rows: order ? [order] : [] },
      runner_profiles: { rows: [{ id: 'rp-1' }] },
      registrations: { rows: hasRegistration ? [{ id: 'reg-1' }] : [] },
    }
    const Page = (await import('@/app/runner/merch/orders/[orderId]/page')).default
    return render(
      await Page({
        params: Promise.resolve({ orderId: 'ord-1' }),
        searchParams: Promise.resolve({ paid }),
      })
    )
  }

  it('celebrates a just-paid confirmation with the order number to keep (FR-72)', async () => {
    await mount(baseOrder, '1')

    expect(screen.getByText('Payment successful')).toBeInTheDocument()
    expect(screen.getByText('Your order is confirmed. Keep this order number:')).toBeInTheDocument()
    expect(screen.getAllByText('MO-1001').length).toBeGreaterThanOrEqual(1)
    expect(screen.getByText('View all my orders')).toBeInTheDocument()
  })

  it('renders the standing order number + pickup timeline otherwise', async () => {
    await mount({ ...baseOrder, status: 'ready' })

    expect(screen.getByText('Order number')).toBeInTheDocument()
    expect(screen.getAllByText('MO-1001').length).toBeGreaterThanOrEqual(2)
    expect(screen.getByText('Ready to collect at REPC')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Digital BIB QR' })).toHaveAttribute('href', '/runner/events/evt-1/bib')
  })

  it('shows manual order-number collection instructions for pickup buyers without a Digital BIB', async () => {
    await mount({ ...baseOrder, status: 'ready' }, undefined, false)

    expect(screen.queryByRole('link', { name: 'Digital BIB QR' })).toBeNull()
    expect(screen.getByText(/manual collection/i)).toBeInTheDocument()
  })

  it('a shipped delivery order shows the address, courier, tracking and delivery timeline', async () => {
    await mount({
      ...baseOrder,
      status: 'shipped',
      fulfillment_method: 'delivery',
      event_id: null,
      events: null,
      checkout_id: 'chk-1',
      shipping_address: { ...ADDRESS, country: 'MY' },
      delivery_fee: '8.00',
      courier_name: 'J&T Express',
      tracking_number: 'JT123',
      shipped_at: '2026-01-02T10:00:00Z',
    })

    expect(screen.getAllByText('Shipped').length).toBeGreaterThan(0)
    expect(screen.getByText('Shipped by the organizer')).toBeInTheDocument()
    expect(screen.getByText('Run Runner')).toBeInTheDocument()
    expect(screen.getByText('50450 Kuala Lumpur')).toBeInTheDocument()
    expect(screen.getByText('J&T Express')).toBeInTheDocument()
    expect(screen.getByText('JT123')).toBeInTheDocument()
    expect(screen.getByText('RM 8.00')).toBeInTheDocument()
    // no REPC collection notice for a delivery order
    expect(screen.queryByRole('link', { name: 'Digital BIB QR' })).toBeNull()
  })

  it('a pending order inside a checkout points to the checkout for payment', async () => {
    await mount({ ...baseOrder, status: 'pending', paid_at: null, checkout_id: 'chk-1' })
    expect(screen.getByRole('link', { name: 'Go to checkout to pay' })).toHaveAttribute('href', '/runner/merch/checkouts/chk-1')
    expect(screen.queryByTestId('pending-actions')).toBeNull()
  })

  it('a pending pre-098 order keeps its own pay/cancel actions', async () => {
    await mount({ ...baseOrder, status: 'pending', paid_at: null })
    expect(screen.getByTestId('pending-actions')).toHaveTextContent('order:ord-1')
  })

  it('explains a cancelled order using the runner-facing cancel reason', async () => {
    await mount({ ...baseOrder, status: 'cancelled', cancel_reason: 'expired', paid_at: null, payment_ref: null })

    expect(screen.getByText('Payment was not completed within the reservation time.')).toBeInTheDocument()
  })

  it('shows items, the server-side total and the payment reference', async () => {
    await mount(baseOrder)

    expect(screen.getByText('Finisher Tee')).toBeInTheDocument()
    expect(screen.getByText(/M · 2 × RM 27.50/)).toBeInTheDocument()
    expect(screen.getAllByText('RM 55.00').length).toBeGreaterThan(0)
    expect(screen.getByText('HP-123')).toBeInTheDocument()
  })

  it('404s an order the runner cannot see (RLS empty result)', async () => {
    await expect(mount(null)).rejects.toThrow(/NOT_FOUND/)
  })
})
