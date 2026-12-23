import type { SupabaseClient } from '@supabase/supabase-js'
import type { ShirtStockRow } from '@/components/repc/shirt-stock'
import { MERCH_SIZE_PRESETS } from '@/lib/merch'

export type CheckinCounts = {
  /** null when the count failed: a wrong number is worse than none. */
  kits: { collected: number; total: number } | null
  /** null when the read failed. */
  stock: ShirtStockRow[] | null
}

const sizeRank = (size: string) => {
  const index = (MERCH_SIZE_PRESETS as readonly string[]).indexOf(size)
  return index === -1 ? MERCH_SIZE_PRESETS.length : index
}

/** Kits handed over and shirts left. Read by the check-in page, then again by the browser while it is open. */
export async function getCheckinCounts(supabase: SupabaseClient, eventId: string): Promise<CheckinCounts> {
  const registrations = () =>
    supabase.from('registrations').select('id', { count: 'exact', head: true }).eq('event_id', eventId)

  const [confirmed, collected, inventory] = await Promise.all([
    registrations().in('payment_status', ['paid', 'waived']),
    registrations().eq('checked_in', true),
    supabase.from('event_shirt_inventory').select('size, initial_qty, claimed_qty').eq('event_id', eventId),
  ])

  return {
    kits:
      typeof confirmed.count === 'number' && typeof collected.count === 'number'
        ? { collected: collected.count, total: confirmed.count }
        : null,
    stock:
      inventory.data
        ?.map((row) => ({ size: row.size as string, remaining: (row.initial_qty ?? 0) - (row.claimed_qty ?? 0) }))
        .sort((a, b) => sizeRank(a.size) - sizeRank(b.size)) ?? null,
  }
}
