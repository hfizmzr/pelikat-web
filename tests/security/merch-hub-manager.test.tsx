// Covers: FR-37–FR-41 (UC08 merch hub: listings, stock, orders, fulfillment, sales summary) — hub manager

import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'

/**
 * Merch Hub Manager contract tests (FR-37..FR-41), organizer side:
 *  - FR-37: saveMerchProduct create/update with variants (validation,
 *    variant diffing, rollback on variant failure, image cleanup).
 *  - FR-38: updateMerchVariantStock bounds + stockLevel low-stock warning
 *    thresholds.
 *  - FR-40: updateMerchOrderStatus → merch_update_order_status(uuid[])
 *    bulk RPC, and the OrderTable status filter + bulk fulfilment UI.
 *  - FR-41: getMerchHubData aggregation (sales/paid/pending counts).
 *  - 098: store-wide products (no event, delivery only), order deadlines,
 *    fulfilment-aware transitions, shipping via merch_ship_order, and the
 *    All / Store-wide / per-event hub scope.
 *
 * Supabase server client is mocked in-file (same pattern as
 * repc-checkin.test.ts); the OrderTable test exercises the REAL
 * updateMerchOrderStatus action through the mocked client.
 */

const h = vi.hoisted(() => ({
  user: null as Record<string, unknown> | null,
  tables: {} as Record<
    string,
    {
      rows?: unknown[]
      error?: { message: string } | null
      insertSingle?: unknown
      insertError?: { code?: string; message: string } | null
      updateRows?: unknown[]
      updateError?: { message: string } | null
      deleteError?: { code?: string; message: string } | null
    }
  >,
  inserts: [] as { table: string; row: Record<string, unknown> }[],
  updates: [] as { table: string; row: Record<string, unknown>; eqs: unknown[][] }[],
  deletes: [] as { table: string; eqs: unknown[][]; ins: unknown[][] }[],
  rpcCalls: [] as { name: string; args: Record<string, unknown> }[],
  rpcData: null as unknown,
  rpcError: null as { message: string } | null,
  storageRemovals: [] as string[],
  revalidated: [] as string[],
  safeProfiles: {} as Record<string, { full_name: string | null } | null>,
  selects: [] as { table: string; eqs: unknown[][]; ins: unknown[][]; nulls: string[] }[],
}))

vi.mock('@/lib/auth/requireUser', () => ({
  requireAuth: async () => {
    if (!h.user) {
      // next/navigation redirect throws NEXT_REDIRECT — the actions never
      // reach the database for anonymous callers.
      throw new Error('NEXT_REDIRECT: /login')
    }
    return { supabase: makeClient(), user: h.user }
  },
}))

vi.mock('next/cache', () => ({
  revalidatePath: (path: string) => {
    h.revalidated.push(path)
  },
}))

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn() }),
  redirect: () => {
    throw new Error('NEXT_REDIRECT: /login')
  },
}))

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}))

vi.mock('@/lib/runner-profiles-safe', () => ({
  getSafeRunnerProfiles: async () => new Map(Object.entries(h.safeProfiles)),
}))

function makeClient() {
  const table = (name: string) => h.tables[name] ?? {}
  const resolveSelect = (name: string) => ({
    data: (table(name).rows as unknown) ?? null,
    error: table(name).error ?? null,
  })

  const makeBuilder = (name: string) => {
    const q = {
      table: name,
      select: undefined as string | undefined,
      eqs: [] as unknown[][],
      ins: [] as unknown[][],
      nulls: [] as unknown[][],
    }
    h.selects.push(q)
    const b: Record<string, unknown> = {
      select: (cols: string) => {
        q.select = cols
        return b
      },
      eq: (col: unknown, val: unknown) => {
        q.eqs.push([col, val])
        return b
      },
      in: (col: unknown, vals: unknown[]) => {
        q.ins.push([col, vals])
        return b
      },
      is: (col: string, val: unknown) => {
        q.nulls.push([col, val])
        return b
      },
      gt: () => b,
      or: () => b,
      limit: () => b,
      order: () => b,
      // plain select chains are awaited directly → { data: rows[] }
      then: (res: (v: unknown) => void, rej: (v: unknown) => void) =>
        Promise.resolve(resolveSelect(name)).then(res, rej),
      // .single()/.maybeSingle() return the FIRST row, like PostgREST
      single: async () => ({
        data: (table(name).rows?.[0] as unknown) ?? null,
        error: table(name).error ?? null,
      }),
      maybeSingle: async () => ({
        data: (table(name).rows?.[0] as unknown) ?? null,
        error: table(name).error ?? null,
      }),
    }
    return b
  }

  return {
    auth: { getUser: async () => ({ data: { user: h.user } }) },
    rpc: async (name: string, args: Record<string, unknown>) => {
      h.rpcCalls.push({ name, args })
      return { data: h.rpcData, error: h.rpcError }
    },
    from: (name: string) => ({
      ...makeBuilder(name),
      insert: (rows: Record<string, unknown> | Record<string, unknown>[]) => {
        for (const row of Array.isArray(rows) ? rows : [rows]) {
          h.inserts.push({ table: name, row })
        }
        const t = table(name)
        const thenable = {
          then: (res: (v: unknown) => void) =>
            Promise.resolve({ data: null, error: t.insertError ?? null }).then(res),
        }
        return {
          ...thenable,
          select: () => ({
            single: async () => ({ data: t.insertSingle ?? null, error: t.insertError ?? null }),
          }),
        }
      },
      update: (row: Record<string, unknown>) => {
        const entry = { table: name, row, eqs: [] as unknown[][] }
        h.updates.push(entry)
        const eqChain = {
          eq: (col: unknown, val: unknown) => {
            entry.eqs.push([col, val])
            return eqChain
          },
          select: async () => ({
            data: table(name).updateRows ?? [],
            error: table(name).updateError ?? null,
          }),
        }
        return eqChain
      },
      delete: () => {
        const entry = { table: name, eqs: [] as unknown[][], ins: [] as unknown[][] }
        h.deletes.push(entry)
        const thenable = {
          then: (res: (v: unknown) => void) =>
            Promise.resolve({ data: null, error: table(name).deleteError ?? null }).then(res),
        }
        return {
          ...thenable,
          eq: (col: unknown, val: unknown) => {
            entry.eqs.push([col, val])
            return thenable
          },
          in: (col: unknown, vals: unknown[]) => {
            entry.ins.push([col, vals])
            return thenable
          },
        }
      },
    }),
    storage: {
      from: () => ({
        remove: (paths: string[]) => {
          h.storageRemovals.push(...paths)
          return Promise.resolve({ data: null, error: null })
        },
      }),
    },
  }
}

const organizerUser = { id: 'org-user-1', email: 'org@pelikat.my', app_metadata: { organizer_id: 'org-1' } }

const productInput = (over: Record<string, unknown> = {}) => ({
  eventId: 'evt-1' as string | null,
  orderDeadline: null as string | null,
  fulfillmentMode: 'pickup' as 'pickup' | 'delivery' | 'both',
  deliveryFee: 0,
  deliveryNotes: null as string | null,
  name: 'Finisher Tee',
  description: '  Dri-fit tee  ',
  price: 12.345,
  lowStockThreshold: 5,
  isActive: true,
  imagePath: null as string | null,
  variants: [
    { size: ' M ', color: 'Black', stock: 10 },
    { size: null, color: '', stock: 0 },
  ],
  ...over,
})

beforeEach(() => {
  h.user = organizerUser
  h.tables = {}
  h.inserts = []
  h.updates = []
  h.deletes = []
  h.rpcCalls = []
  h.rpcData = null
  h.rpcError = null
  h.storageRemovals = []
  h.revalidated = []
  h.safeProfiles = {}
  h.selects = []
})

afterEach(() => cleanup())

describe('FR-37: saveMerchProduct — product create with variants', () => {
  it('inserts the product with organizer + event ownership and normalized variants', async () => {
    h.tables['merch_products'] = { insertSingle: { id: 'prod-1' } }

    const { saveMerchProduct } = await import('@/components/merch/actions')
    const result = await saveMerchProduct(productInput())

    expect(result).toEqual({ ok: true, data: { id: 'prod-1' } })
    expect(h.inserts[0]).toEqual({
      table: 'merch_products',
      row: {
        name: 'Finisher Tee',
        description: 'Dri-fit tee',
        price: 12.35, // server rounds to 2 dp — never trusts raw input
        low_stock_threshold: 5,
        is_active: true,
        image_path: null,
        event_id: 'evt-1',
        order_deadline: null, // the database defaults it to the end of the event day
        fulfillment_mode: 'pickup',
        delivery_fee: 0,
        delivery_notes: null,
        updated_at: expect.any(String),
        organizer_id: 'org-1',
      },
    })
    expect(h.inserts.slice(1)).toEqual([
      {
        table: 'merch_variants',
        row: { size: 'M', color: 'Black', stock: 10, product_id: 'prod-1' },
      },
      {
        table: 'merch_variants',
        row: { size: null, color: null, stock: 0, product_id: 'prod-1' },
      },
    ])
    expect(h.revalidated).toEqual(['/organizer/merch', '/organizer/mobile/merch'])
  })

  it('rejects invalid input before touching the database', async () => {
    const { saveMerchProduct } = await import('@/components/merch/actions')

    expect(await saveMerchProduct(productInput({ name: '   ' }))).toEqual({
      ok: false,
      error: 'Product name is required.',
    })
    expect(await saveMerchProduct(productInput({ price: -1 }))).toEqual({
      ok: false,
      error: 'Price must be 0 or more.',
    })
    expect(await saveMerchProduct(productInput({ lowStockThreshold: 1.5 }))).toEqual({
      ok: false,
      error: 'Low-stock threshold must be a whole number, 0 or more.',
    })
    expect(await saveMerchProduct(productInput({ variants: [] }))).toEqual({
      ok: false,
      error: 'Add at least one variant.',
    })
    expect(
      await saveMerchProduct(productInput({ variants: [{ size: 'M', color: null, stock: -1 }] }))
    ).toEqual({ ok: false, error: 'Stock must be a whole number, 0 or more.' })

    expect(h.inserts).toHaveLength(0)
  })

  it('098: store-wide products must be delivery-only and carry a deadline', async () => {
    const { saveMerchProduct } = await import('@/components/merch/actions')
    const deadline = '2026-12-31T15:59:00.000Z'

    expect(await saveMerchProduct(productInput({ eventId: null, orderDeadline: deadline }))).toEqual({
      ok: false,
      error: "Pickup happens at an event's REPC. Link an event or sell with delivery only.",
    })
    expect(
      await saveMerchProduct(productInput({ eventId: null, fulfillmentMode: 'both', orderDeadline: deadline }))
    ).toMatchObject({ ok: false })
    expect(await saveMerchProduct(productInput({ eventId: null, fulfillmentMode: 'delivery' }))).toEqual({
      ok: false,
      error: 'Set an order deadline for this product.',
    })
    expect(
      await saveMerchProduct(productInput({ fulfillmentMode: 'delivery', deliveryFee: -2 }))
    ).toEqual({ ok: false, error: 'Delivery fee must be 0 or more.' })
    expect(await saveMerchProduct(productInput({ orderDeadline: 'not a date' }))).toEqual({
      ok: false,
      error: 'Order deadline is not a valid date.',
    })
    expect(h.inserts).toHaveLength(0)
  })

  it('098: inserts a store-wide delivery product with a rounded delivery fee', async () => {
    h.tables['merch_products'] = { insertSingle: { id: 'prod-2' } }
    const { saveMerchProduct } = await import('@/components/merch/actions')

    const result = await saveMerchProduct(
      productInput({
        eventId: null,
        fulfillmentMode: 'delivery',
        orderDeadline: '2026-12-31T15:59:00.000Z',
        deliveryFee: 8.005,
        deliveryNotes: '  Peninsular only  ',
      })
    )

    expect(result).toEqual({ ok: true, data: { id: 'prod-2' } })
    expect(h.inserts[0].row).toMatchObject({
      event_id: null,
      order_deadline: '2026-12-31T15:59:00.000Z',
      fulfillment_mode: 'delivery',
      delivery_fee: 8.01,
      delivery_notes: 'Peninsular only',
    })
  })

  it('098: a pickup-only product never stores a delivery fee or notes', async () => {
    h.tables['merch_products'] = { insertSingle: { id: 'prod-3' } }
    const { saveMerchProduct } = await import('@/components/merch/actions')
    await saveMerchProduct(productInput({ deliveryFee: 10, deliveryNotes: 'stale' }))
    expect(h.inserts[0].row).toMatchObject({ delivery_fee: 0, delivery_notes: null })
  })

  it('rolls the product back when variant creation fails (23505 friendly message)', async () => {
    h.tables['merch_products'] = { insertSingle: { id: 'prod-1' } }
    h.tables['merch_variants'] = { insertError: { code: '23505', message: 'duplicate key' } }

    const { saveMerchProduct } = await import('@/components/merch/actions')
    const result = await saveMerchProduct(productInput())

    expect(result).toEqual({ ok: false, error: 'Each variant must have a unique size and color.' })
    // the half-created product is deleted again
    expect(h.deletes).toEqual([{ table: 'merch_products', eqs: [['id', 'prod-1']], ins: [] }])
  })

  it('anonymous callers are redirected before any write', async () => {
    h.user = null
    const { saveMerchProduct } = await import('@/components/merch/actions')
    await expect(saveMerchProduct(productInput())).rejects.toThrow(/NEXT_REDIRECT/)
    expect(h.inserts).toHaveLength(0)
  })
})

describe('FR-37: saveMerchProduct — product update with variant diffing', () => {
  const existing = {
    id: 'prod-1',
    image_path: 'old.png',
    merch_variants: [{ id: 'v-keep' }, { id: 'v-remove' }],
  }

  const updateInput = productInput({
    id: 'prod-1',
    imagePath: null, // image removed → old file deleted from storage
    variants: [
      { id: 'v-keep', size: 'M', color: 'Black', stock: 4 },
      { size: 'L', color: null, stock: 2 }, // new
    ],
  })

  it('removes deleted variants first, updates kept ones scoped to the product, inserts new ones', async () => {
    h.tables['merch_products'] = { rows: [existing], updateRows: [{ id: 'prod-1' }] }
    h.tables['merch_variants'] = { updateRows: [{ id: 'v-keep' }] }

    const { saveMerchProduct } = await import('@/components/merch/actions')
    const result = await saveMerchProduct(updateInput)

    expect(result).toEqual({ ok: true, data: { id: 'prod-1' } })
    expect(h.deletes).toEqual([
      { table: 'merch_variants', eqs: [], ins: [['id', ['v-remove']]] },
    ])
    const variantUpdate = h.updates.find((u) => u.table === 'merch_variants')
    expect(variantUpdate?.row).toEqual({ size: 'M', color: 'Black', stock: 4 })
    // variant edits are scoped to the product — never another product's variant
    expect(variantUpdate?.eqs).toEqual([['id', 'v-keep'], ['product_id', 'prod-1']])
    expect(h.inserts).toEqual([
      {
        table: 'merch_variants',
        row: { size: 'L', color: null, stock: 2, product_id: 'prod-1' },
      },
    ])
    expect(h.storageRemovals).toEqual(['old.png'])
  })

  it('maps a referenced variant (23503) to the restock-instead-of-delete message', async () => {
    h.tables['merch_products'] = { rows: [existing] }
    h.tables['merch_variants'] = { deleteError: { code: '23503', message: 'foreign key' } }

    const { saveMerchProduct } = await import('@/components/merch/actions')
    const result = await saveMerchProduct(updateInput)

    expect(result).toEqual({
      ok: false,
      error: 'A variant you removed already has orders. Set its stock to 0 instead.',
    })
    // no product/variant writes happened after the failed delete
    expect(h.updates).toHaveLength(0)
    expect(h.inserts).toHaveLength(0)
  })
})

describe('FR-38: stock edits + low-stock warning thresholds', () => {
  it('updateMerchVariantStock rejects non-integer / negative stock without a write', async () => {
    const { updateMerchVariantStock } = await import('@/components/merch/actions')

    expect(await updateMerchVariantStock([{ id: 'v1', stock: -1 }])).toEqual({
      ok: false,
      error: 'Stock must be a whole number, 0 or more.',
    })
    expect(await updateMerchVariantStock([{ id: 'v1', stock: 2.5 }])).toEqual({
      ok: false,
      error: 'Stock must be a whole number, 0 or more.',
    })
    expect(h.updates).toHaveLength(0)
  })

  it('applies the stock edit to the exact variant and revalidates the hub', async () => {
    h.tables['merch_variants'] = { updateRows: [{ id: 'v1' }] }

    const { updateMerchVariantStock } = await import('@/components/merch/actions')
    const result = await updateMerchVariantStock([
      { id: 'v1', stock: 3 },
      { id: 'v2', stock: 0 },
    ])

    expect(result).toEqual({ ok: true, data: undefined })
    expect(h.updates).toEqual([
      { table: 'merch_variants', row: { stock: 3 }, eqs: [['id', 'v1']] },
      { table: 'merch_variants', row: { stock: 0 }, eqs: [['id', 'v2']] },
    ])
    expect(h.revalidated).toEqual(['/organizer/merch', '/organizer/mobile/merch'])
  })

  it('surfaces an unknown variant instead of silently succeeding', async () => {
    h.tables['merch_variants'] = { updateRows: [] }

    const { updateMerchVariantStock } = await import('@/components/merch/actions')
    expect(await updateMerchVariantStock([{ id: 'ghost', stock: 1 }])).toEqual({
      ok: false,
      error: 'Variant not found. Refresh and try again.',
    })
  })

  it('stockLevel drives the warning threshold (out / low / ok)', async () => {
    const { stockLevel } = await import('@/lib/merch')
    expect(stockLevel(0, 5)).toBe('out')
    expect(stockLevel(1, 5)).toBe('low')
    expect(stockLevel(5, 5)).toBe('low') // == threshold still warns
    expect(stockLevel(6, 5)).toBe('ok')
  })
})

describe('FR-40: updateMerchOrderStatus — bulk merch_update_order_status(uuid[])', () => {
  it('refuses an empty selection without an RPC', async () => {
    const { updateMerchOrderStatus } = await import('@/components/merch/actions')
    expect(await updateMerchOrderStatus([], 'ready')).toEqual({
      ok: false,
      error: 'No orders selected.',
    })
    expect(h.rpcCalls).toHaveLength(0)
  })

  it('passes the exact uuid[] args and reports updated vs skipped', async () => {
    h.rpcData = 2

    const { updateMerchOrderStatus } = await import('@/components/merch/actions')
    const result = await updateMerchOrderStatus(['o1', 'o2', 'o3'], 'ready')

    expect(result).toEqual({ ok: true, data: { updated: 2, skipped: 1 } })
    expect(h.rpcCalls).toEqual([
      {
        name: 'merch_update_order_status',
        args: { p_order_ids: ['o1', 'o2', 'o3'], p_status: 'ready' },
      },
    ])
    expect(h.revalidated).toEqual(['/organizer/merch', '/organizer/mobile/merch'])
  })

  it('surfaces RPC rejections (e.g. unsupported status) to the organizer', async () => {
    h.rpcError = { message: 'Unsupported status: pending' }

    const { updateMerchOrderStatus } = await import('@/components/merch/actions')
    expect(await updateMerchOrderStatus(['o1'], 'pending')).toEqual({
      ok: false,
      error: 'Unsupported status: pending',
    })
  })

  it('the UI transitions match the states the SQL RPC accepts (098)', async () => {
    const { merchStatusTransitions, MERCH_ORDER_STATUSES } = await import('@/lib/merch')
    const table = (fulfillmentMethod: 'pickup' | 'delivery', inCheckout: boolean) =>
      Object.fromEntries(
        MERCH_ORDER_STATUSES.map((status) => [status, merchStatusTransitions({ status, fulfillmentMethod, inCheckout })])
      )

    // mirrors merch_update_order_status's CASE in migration 098
    expect(table('pickup', false)).toEqual({
      pending: ['cancelled'],
      confirmed: ['ready', 'cancelled'],
      ready: ['collected', 'confirmed', 'cancelled'],
      collected: ['ready'],
      shipped: [],
      delivered: [],
      cancelled: [],
    })
    // shipping goes through merch_ship_order, so it is not a status move here
    expect(table('delivery', false)).toEqual({
      pending: ['cancelled'],
      confirmed: ['cancelled'],
      ready: [],
      collected: [],
      shipped: ['delivered', 'confirmed'],
      delivered: [],
      cancelled: [],
    })
    // a pending order in a runner checkout is cancelled with the checkout only
    expect(table('pickup', true).pending).toEqual([])
    expect(table('delivery', true).pending).toEqual([])
  })
})

describe('FR-40 (098): shipMerchOrder — merch_ship_order', () => {
  it('trims and passes the courier + tracking number', async () => {
    const { shipMerchOrder } = await import('@/components/merch/actions')
    const result = await shipMerchOrder({ orderId: 'o-d1', courierName: '  J&T  ', trackingNumber: ' JT123 ' })
    expect(result).toEqual({ ok: true, data: undefined })
    expect(h.rpcCalls).toEqual([
      {
        name: 'merch_ship_order',
        args: { p_order_id: 'o-d1', p_courier_name: 'J&T', p_tracking_number: 'JT123' },
      },
    ])
    expect(h.revalidated).toEqual(['/organizer/merch', '/organizer/mobile/merch'])
  })

  it('sends a blank tracking number as null', async () => {
    const { shipMerchOrder } = await import('@/components/merch/actions')
    await shipMerchOrder({ orderId: 'o-d1', courierName: 'Pos Laju', trackingNumber: '  ' })
    expect(h.rpcCalls[0].args).toMatchObject({ p_tracking_number: null })
  })

  it('validates before calling the RPC and surfaces RPC errors', async () => {
    const { shipMerchOrder } = await import('@/components/merch/actions')
    expect(await shipMerchOrder({ orderId: 'o-d1', courierName: ' ', trackingNumber: null })).toEqual({
      ok: false,
      error: 'Enter the courier name.',
    })
    expect(
      await shipMerchOrder({ orderId: 'o-d1', courierName: 'x'.repeat(61), trackingNumber: null })
    ).toMatchObject({ ok: false })
    expect(h.rpcCalls).toHaveLength(0)

    h.rpcError = { message: 'Order MO-1 is for pickup, not delivery' }
    expect(await shipMerchOrder({ orderId: 'o-1', courierName: 'J&T', trackingNumber: null })).toEqual({
      ok: false,
      error: 'Order MO-1 is for pickup, not delivery',
    })
  })
})

describe('FR-40: OrderTable — status filter + bulk fulfilment through the real action', () => {
  const pickup = {
    fulfillmentMethod: 'pickup' as const,
    inCheckout: true,
    shippingAddress: null,
    deliveryFee: 0,
    courierName: null,
    trackingNumber: null,
  }
  const delivery = {
    ...pickup,
    fulfillmentMethod: 'delivery' as const,
    deliveryFee: 8,
    shippingAddress: {
      recipient_name: 'Eve Runner',
      phone: '0123456789',
      line1: '1 Jalan Larian',
      postcode: '50450',
      city: 'Kuala Lumpur',
      state: 'WP Kuala Lumpur',
    },
  }
  const orders = [
    { ...pickup, id: 'o-c1', orderNumber: 'MO-1001', status: 'confirmed' as const, total: 20, createdAt: '2026-01-01T00:00:00Z', runnerName: 'Abu', bibNumber: 'A001', items: [{ label: 'Finisher Tee (M)', quantity: 1 }] },
    { ...pickup, id: 'o-c2', orderNumber: 'MO-1002', status: 'confirmed' as const, total: 35, createdAt: '2026-01-02T00:00:00Z', runnerName: 'Ben', bibNumber: 'A002', items: [{ label: 'Cap', quantity: 1 }] },
    { ...pickup, id: 'o-r1', orderNumber: 'MO-1003', status: 'ready' as const, total: 12, createdAt: '2026-01-03T00:00:00Z', runnerName: 'Cara', bibNumber: 'B001', items: [{ label: 'Tumbler', quantity: 1 }] },
    { ...pickup, id: 'o-p1', orderNumber: 'MO-1004', status: 'pending' as const, total: 12, createdAt: '2026-01-04T00:00:00Z', runnerName: 'Dan', bibNumber: null, items: [{ label: 'Tumbler', quantity: 1 }] },
  ]
  const deliveryOrders = [
    { ...delivery, id: 'o-d1', orderNumber: 'MO-2001', status: 'confirmed' as const, total: 48, createdAt: '2026-01-05T00:00:00Z', runnerName: 'Eve', bibNumber: null, items: [{ label: 'Store Tote', quantity: 1 }] },
    { ...delivery, id: 'o-d2', orderNumber: 'MO-2002', status: 'shipped' as const, total: 48, createdAt: '2026-01-06T00:00:00Z', runnerName: 'Fay', bibNumber: null, courierName: 'J&T', trackingNumber: 'JT999', items: [{ label: 'Store Tote', quantity: 1 }] },
  ]

  it('filters orders by status tab (pending excluded from Ready)', async () => {
    const { OrderTable } = await import('@/components/merch/order-table')
    render(<OrderTable orders={orders} />)

    expect(screen.getAllByText('MO-1001').length).toBeGreaterThan(0)
    fireEvent.click(screen.getByRole('tab', { name: /Ready/ }))

    expect(screen.getAllByText('MO-1003').length).toBeGreaterThan(0)
    expect(screen.queryByText('MO-1001')).toBeNull()
    expect(screen.queryByText('MO-1004')).toBeNull()
  })

  it('search narrows by order number / runner / BIB', async () => {
    const { OrderTable } = await import('@/components/merch/order-table')
    render(<OrderTable orders={orders} />)

    fireEvent.change(screen.getByLabelText('Search orders'), { target: { value: 'A001' } })

    expect(screen.getAllByText('MO-1001').length).toBeGreaterThan(0)
    expect(screen.queryByText('MO-1002')).toBeNull()
  })

  it('select-all + Mark ready bulk-fulfils only confirmed orders via merch_update_order_status', async () => {
    const { OrderTable } = await import('@/components/merch/order-table')
    render(<OrderTable orders={orders} />)

    fireEvent.click(screen.getByLabelText('Select all visible orders'))
    // 4 selected, but only the 2 confirmed are fulfilment candidates
    const bulkReady = screen.getByRole('button', { name: /Mark ready \(2\)/ })
    expect(bulkReady).not.toBeDisabled()

    fireEvent.click(bulkReady)
    await waitFor(() => expect(h.rpcCalls).toHaveLength(1))

    // real action → real RPC args; only the 2 confirmed orders are sent
    expect(h.rpcCalls[0]).toEqual({
      name: 'merch_update_order_status',
      args: { p_order_ids: ['o-c1', 'o-c2'], p_status: 'ready' },
    })
    // success clears the selection — the bulk bar disappears
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: /Mark ready/ })).toBeNull()
    )
  })

  it('Mark ready stays disabled when the selection has nothing to fulfil', async () => {
    const { OrderTable } = await import('@/components/merch/order-table')
    render(<OrderTable orders={orders} />)

    fireEvent.click(screen.getAllByLabelText('Select MO-1004')[0]) // pending only
    expect(screen.getByRole('button', { name: /Mark ready \(0\)/ })).toBeDisabled()
    expect(screen.getByRole('button', { name: /Mark collected \(0\)/ })).toBeDisabled()
    expect(h.rpcCalls).toHaveLength(0)
  })

  it('098: delivery orders show the address and are shipped through merch_ship_order', async () => {
    const { OrderTable } = await import('@/components/merch/order-table')
    render(<OrderTable orders={[...orders, ...deliveryOrders]} />)

    expect(screen.getAllByText(/1 Jalan Larian/).length).toBeGreaterThan(0)
    expect(screen.getAllByText(/J&T · JT999/).length).toBeGreaterThan(0)

    // the confirmed delivery order offers Ship, never "Ready"
    fireEvent.click(screen.getAllByRole('button', { name: 'Ship' })[0])
    fireEvent.change(screen.getByLabelText('Courier *'), { target: { value: 'Pos Laju' } })
    fireEvent.change(screen.getByLabelText('Tracking number'), { target: { value: 'EP123MY' } })
    fireEvent.click(screen.getByRole('button', { name: 'Mark shipped' }))

    await waitFor(() => expect(h.rpcCalls).toHaveLength(1))
    expect(h.rpcCalls[0]).toEqual({
      name: 'merch_ship_order',
      args: { p_order_id: 'o-d1', p_courier_name: 'Pos Laju', p_tracking_number: 'EP123MY' },
    })
  })

  it('098: bulk Mark ready skips delivery orders; Mark delivered takes shipped ones', async () => {
    const { OrderTable } = await import('@/components/merch/order-table')
    render(<OrderTable orders={[...orders, ...deliveryOrders]} />)

    fireEvent.click(screen.getByLabelText('Select all visible orders'))
    expect(screen.getByRole('button', { name: /Mark ready \(2\)/ })).not.toBeDisabled()

    fireEvent.click(screen.getByRole('button', { name: /Mark delivered \(1\)/ }))
    await waitFor(() => expect(h.rpcCalls).toHaveLength(1))
    expect(h.rpcCalls[0]).toEqual({
      name: 'merch_update_order_status',
      args: { p_order_ids: ['o-d2'], p_status: 'delivered' },
    })
  })
})

describe('FR-41: getMerchHubData — sales summary aggregation', () => {
  const hubRows = () => ({
    merch_products: {
      rows: [
        {
          id: 'p1', event_id: 'evt-1', name: 'Finisher Tee', description: null, price: '19.50',
          is_active: true, image_path: null, low_stock_threshold: 5,
          order_deadline: '2026-12-01T15:59:59Z', fulfillment_mode: 'both', delivery_fee: '8.00', delivery_notes: null,
          merch_variants: [{ id: 'v2', size: 'L', color: null, stock: 4 }, { id: 'v1', size: 'M', color: null, stock: 2 }],
        },
      ],
    },
    merch_orders: {
      rows: [
        { id: 'o1', order_number: 'MO-1', status: 'confirmed', total_amount: '39.00', created_at: 't', ready_at: null, collected_at: null, event_id: 'evt-1', checkout_id: 'chk-1', fulfillment_method: 'pickup', runner_id: 'r1', merch_order_items: [{ quantity: 2, unit_price: 19.5, merch_variants: { size: 'M', color: null, merch_products: { name: 'Finisher Tee' } } }] },
        { id: 'o2', order_number: 'MO-2', status: 'ready', total_amount: '19.50', created_at: 't', ready_at: null, collected_at: null, event_id: 'evt-1', checkout_id: 'chk-1', fulfillment_method: 'pickup', runner_id: 'r1', merch_order_items: [{ quantity: 1, unit_price: 19.5, merch_variants: { size: 'M', color: null, merch_products: { name: 'Finisher Tee' } } }] },
        { id: 'o3', order_number: 'MO-3', status: 'collected', total_amount: '19.50', created_at: 't', ready_at: null, collected_at: null, event_id: 'evt-1', checkout_id: 'chk-1', fulfillment_method: 'pickup', runner_id: 'r-unknown', merch_order_items: [{ quantity: 1, unit_price: 19.5, merch_variants: null }] },
        { id: 'o4', order_number: 'MO-4', status: 'pending', total_amount: '19.50', created_at: 't', ready_at: null, collected_at: null, event_id: 'evt-1', checkout_id: 'chk-1', fulfillment_method: 'pickup', runner_id: 'r1', merch_order_items: [] },
        { id: 'o5', order_number: 'MO-5', status: 'cancelled', total_amount: '19.50', created_at: 't', ready_at: null, collected_at: null, event_id: 'evt-1', checkout_id: 'chk-1', fulfillment_method: 'pickup', runner_id: 'r1', merch_order_items: [] },
      ],
    },
    merch_product_sales: {
      rows: [{ product_id: 'p1', name: 'Finisher Tee', items_sold: '12', revenue: '345.60' }],
    },
    registrations: { rows: [{ runner_id: 'r1', event_id: 'evt-1', bib_number: 'A001' }] },
  })

  it('counts paid orders from confirmed/ready/collected only, and pending separately', async () => {
    h.tables = hubRows()
    h.safeProfiles = { r1: { full_name: 'Abu Runner' } }

    const { getMerchHubData } = await import('@/components/merch/queries')
    const hub = await getMerchHubData(makeClient() as never, 'org-1', {
      kind: 'event',
      event: { id: 'evt-1', name: 'KL Run', event_date: '2026-12-01', status: 'published' },
    })

    expect(hub.paidOrders).toBe(3) // confirmed + ready + collected; pending/cancelled excluded
    expect(hub.pendingOrders).toBe(1)
    expect(hub.error).toBeNull()

    // order rows are shaped for OrderTable, with BIB + safe runner name
    expect(hub.orders[0]).toEqual({
      id: 'o1',
      orderNumber: 'MO-1',
      status: 'confirmed',
      total: 39,
      createdAt: 't',
      runnerName: 'Abu Runner',
      bibNumber: 'A001',
      eventName: null,
      fulfillmentMethod: 'pickup',
      inCheckout: true,
      shippingAddress: null,
      deliveryFee: 0,
      courierName: null,
      trackingNumber: null,
      items: [{ quantity: 2, label: 'Finisher Tee (M)' }],
    })
    // numeric strings from PostgREST are coerced
    expect(hub.products[0].delivery_fee).toBe(8)
    // unknown runner falls back + detached variant renders as removed
    expect(hub.orders[2].runnerName).toBe('Unknown runner')
    expect(hub.orders[2].items[0].label).toBe('Removed item')

    // product variants are sorted canonically
    expect(hub.products[0].merch_variants.map((v) => v.id)).toEqual(['v1', 'v2'])
    // sales numbers are coerced from the view's strings
    expect(hub.sales).toEqual([{ product_id: 'p1', name: 'Finisher Tee', items_sold: 12, revenue: 345.6 }])
  })

  it('propagates a failed source query as a hub error', async () => {
    const rows = hubRows()
    h.tables = { ...rows, merch_product_sales: { rows: [], error: { message: 'view missing' } } }

    const { getMerchHubData } = await import('@/components/merch/queries')
    const hub = await getMerchHubData(makeClient() as never, 'org-1', { kind: 'all' })

    expect(hub.error).toEqual({ message: 'view missing' })
  })

  it('098: scopes every query to the organizer, then to the event or store-wide merch', async () => {
    const { getMerchHubData } = await import('@/components/merch/queries')
    const hubTables = ['merch_products', 'merch_orders', 'merch_product_sales']
    const scoped = () => h.selects.filter((q) => hubTables.includes(q.table))

    h.tables = hubRows()
    await getMerchHubData(makeClient() as never, 'org-1', { kind: 'all' })
    for (const q of scoped()) {
      expect(q.eqs).toEqual([['organizer_id', 'org-1']])
      expect(q.nulls).toEqual([])
    }

    h.selects = []
    await getMerchHubData(makeClient() as never, 'org-1', { kind: 'store' })
    for (const q of scoped()) {
      expect(q.eqs).toEqual([['organizer_id', 'org-1']])
      expect(q.nulls).toEqual([['event_id', null]])
    }

    h.selects = []
    await getMerchHubData(makeClient() as never, 'org-1', {
      kind: 'event',
      event: { id: 'evt-1', name: 'KL Run', event_date: '2026-12-01', status: 'published' },
    })
    expect(scoped()).toHaveLength(3)
    for (const q of scoped()) expect(q.eqs).toEqual([['organizer_id', 'org-1'], ['event_id', 'evt-1']])
  })

  it('098: pickMerchScope defaults to all merch and accepts store / own events only', async () => {
    const { pickMerchScope, merchScopeValue } = await import('@/components/merch/queries')
    const events = [{ id: 'evt-1', name: 'KL Run', event_date: '2026-12-01', status: 'published' }]
    expect(pickMerchScope(events)).toEqual({ kind: 'all' })
    expect(pickMerchScope(events, 'store')).toEqual({ kind: 'store' })
    expect(pickMerchScope(events, 'evt-1')).toEqual({ kind: 'event', event: events[0] })
    expect(pickMerchScope(events, 'someone-elses-event')).toEqual({ kind: 'all' })
    expect(merchScopeValue(pickMerchScope(events, 'evt-1'))).toBe('evt-1')
    expect(merchScopeValue({ kind: 'store' })).toBe('store')
  })
})
