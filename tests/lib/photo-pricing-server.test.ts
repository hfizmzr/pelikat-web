import { describe, it, expect, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { loadPhotoPricing } from '@/lib/photo-pricing-server'

interface QueryResult {
  data: unknown
  error?: { message: string } | null
}

function makeSupabaseMock(results: {
  pricing?: QueryResult
  bundles?: QueryResult
  event?: QueryResult
  defaultFee?: QueryResult
}) {
  const calls: Array<{ table: string; op: string; args: unknown[] }> = []

  const buildChain = (table: string, result: QueryResult) => {
    const chain = {
      select: vi.fn((...args: unknown[]) => {
        calls.push({ table, op: 'select', args })
        return chain
      }),
      eq: vi.fn((...args: unknown[]) => {
        calls.push({ table, op: 'eq', args })
        return chain
      }),
      order: vi.fn((...args: unknown[]) => {
        calls.push({ table, op: 'order', args })
        return Promise.resolve({ data: result.data, error: result.error ?? null })
      }),
      maybeSingle: vi.fn(() => {
        calls.push({ table, op: 'maybeSingle', args: [] })
        return Promise.resolve({ data: result.data, error: result.error ?? null })
      }),
    }
    return chain
  }

  const supabase = {
    from: vi.fn((table: string) => {
      switch (table) {
        case 'event_photo_pricing':
          return buildChain(table, results.pricing ?? { data: null })
        case 'event_photo_bundles':
          return buildChain(table, results.bundles ?? { data: [] })
        case 'events':
          return buildChain(table, results.event ?? { data: null })
        case 'platform_settings':
          return buildChain(table, results.defaultFee ?? { data: null })
        default:
          throw new Error(`Unexpected table: ${table}`)
      }
    }),
  }

  return { supabase: supabase as unknown as SupabaseClient, calls }
}

describe('loadPhotoPricing', () => {
  it('uses event photo_fee_pct override when present and coerces numeric fields', async () => {
    const { supabase, calls } = makeSupabaseMock({
      pricing: { data: { single_price: '12.50' } },
      bundles: {
        data: [
          { id: 'b-1', name: 'Pack of 3', photo_count: 3, price: '29.90' },
          { id: 'b-2', name: 'Pack of 10', photo_count: 10, price: 65 },
        ],
      },
      event: { data: { photo_fee_pct: '8.5' } },
      defaultFee: { data: { value: 6 } },
    })

    const result = await loadPhotoPricing(supabase, 'evt-1', 'organizer')

    expect(result).toEqual({
      initial: {
        singlePrice: 12.5,
        bundles: [
          { id: 'b-1', name: 'Pack of 3', photo_count: 3, price: 29.9 },
          { id: 'b-2', name: 'Pack of 10', photo_count: 10, price: 65 },
        ],
      },
      feePct: 8.5,
      loadError: null,
    })

    expect(calls).toContainEqual({ table: 'event_photo_pricing', op: 'eq', args: ['event_id', 'evt-1'] })
    expect(calls).toContainEqual({ table: 'event_photo_pricing', op: 'eq', args: ['seller', 'organizer'] })
    expect(calls).toContainEqual({ table: 'event_photo_bundles', op: 'eq', args: ['is_active', true] })
    expect(calls).toContainEqual({
      table: 'event_photo_bundles',
      op: 'order',
      args: ['sort_order', { ascending: true }],
    })
    expect(calls).toContainEqual({
      table: 'platform_settings',
      op: 'eq',
      args: ['key', 'default_photo_fee_pct'],
    })
  })

  it('respects a 0% event override instead of falling back', async () => {
    const { supabase } = makeSupabaseMock({
      pricing: { data: { single_price: 0 } },
      bundles: { data: [] },
      event: { data: { photo_fee_pct: 0 } },
      defaultFee: { data: { value: 12 } },
    })

    const result = await loadPhotoPricing(supabase, 'evt-2', 'platform')

    expect(result.feePct).toBe(0)
    expect(result.initial.singlePrice).toBe(0)
    expect(result.initial.bundles).toEqual([])
    expect(result.loadError).toBeNull()
  })

  it('falls back to platform_settings.default_photo_fee_pct when event override is null', async () => {
    const { supabase } = makeSupabaseMock({
      pricing: { data: null },
      bundles: { data: null },
      event: { data: { photo_fee_pct: null } },
      defaultFee: { data: { value: '7.25' } },
    })

    const result = await loadPhotoPricing(supabase, 'evt-3', 'organizer')

    expect(result).toEqual({
      initial: {
        singlePrice: null,
        bundles: [],
      },
      feePct: 7.25,
      loadError: null,
    })
  })

  it('falls back to 5 when default_photo_fee_pct is missing', async () => {
    const { supabase } = makeSupabaseMock({
      event: { data: null },
      defaultFee: { data: null },
    })

    const result = await loadPhotoPricing(supabase, 'evt-4', 'organizer')
    expect(result.feePct).toBe(5)
    expect(result.loadError).toBeNull()
  })

  it('falls back to 5 when default_photo_fee_pct is non-finite/invalid', async () => {
    for (const badValue of ['not-a-number', {}, NaN, Infinity]) {
      const { supabase } = makeSupabaseMock({
        event: { data: { photo_fee_pct: null } },
        defaultFee: { data: { value: badValue } },
      })

      const result = await loadPhotoPricing(supabase, 'evt-5', 'organizer')
      expect(result.feePct).toBe(5)
    }
  })

  it('propagates pricing.error message before bundles.error', async () => {
    const { supabase } = makeSupabaseMock({
      pricing: { data: null, error: { message: 'pricing RLS denied' } },
      bundles: { data: null, error: { message: 'bundles RLS denied' } },
    })

    const result = await loadPhotoPricing(supabase, 'evt-6', 'organizer')
    expect(result.loadError).toBe('pricing RLS denied')
  })

  it('propagates bundles.error message when pricing succeeds', async () => {
    const { supabase } = makeSupabaseMock({
      pricing: { data: { single_price: 15 }, error: null },
      bundles: { data: null, error: { message: 'bundles query failed' } },
    })

    const result = await loadPhotoPricing(supabase, 'evt-7', 'platform')
    expect(result.loadError).toBe('bundles query failed')
    expect(result.initial.singlePrice).toBe(15)
    expect(result.initial.bundles).toEqual([])
  })
})
