import { ChevronRight, ReceiptText } from "lucide-react"
import Link from 'next/link'
import type { Metadata } from 'next'
import { createClient } from '@/lib/supabase/server'
import { getMarketplaceData, type MarketplaceFilters } from '@/components/merch/store/queries'
import { Storefront } from '@/components/merch/store/storefront'
import { StoreHeader } from '@/components/merch/store/store-ui'

export const metadata: Metadata = {
  title: 'Merch store - Pelikat',
  description: 'Shop merch from every Pelikat organizer',
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function readFilters(params: Record<string, string | undefined>): MarketplaceFilters {
  return {
    organizer: params.organizer && UUID.test(params.organizer) ? params.organizer : undefined,
    event: params.event && UUID.test(params.event) ? params.event : undefined,
    fulfillment: params.fulfillment === 'pickup' || params.fulfillment === 'delivery' ? params.fulfillment : undefined,
  }
}

// FR-69 (098): one marketplace with every organizer's open merch. No event
// registration needed; each product shows its order deadline.
export default async function RunnerMerchPage({
  searchParams,
}: {
  searchParams: Promise<{ organizer?: string; event?: string; fulfillment?: string }>
}) {
  const [params, supabase] = await Promise.all([searchParams, createClient()])
  const filters = readFilters(params)

  const {
    data: { user },
  } = await supabase.auth.getUser()
  const { data: profile } = user
    ? await supabase.from('runner_profiles').select('id').eq('user_id', user.id).maybeSingle()
    : { data: null }

  const [data, { count: activeOrders }] = await Promise.all([
    getMarketplaceData(supabase, filters),
    profile
      ? supabase
          .from('merch_orders')
          .select('id', { count: 'exact', head: true })
          .eq('runner_id', profile.id)
          .in('status', ['pending', 'confirmed', 'ready', 'shipped'])
      : Promise.resolve({ count: 0 }),
  ])

  return (
    <div className="flex flex-col w-full min-h-full bg-background pb-6">
      <StoreHeader
        title="Merch store"
        subtitle="From every Pelikat organizer"
        backHref="/runner"
        action={
          <Link
            href="/runner/merch/orders"
            aria-label="My merch orders"
            className="w-10 h-10 flex items-center justify-center rounded-full text-muted-foreground active:bg-card"
          >
            <ReceiptText className="size-[22px]" />
          </Link>
        }
      />

      {(activeOrders ?? 0) > 0 && (
        <div className="px-5 pt-5">
          <Link
            href="/runner/merch/orders"
            className="flex items-center gap-3 p-4 rounded-2xl bg-card border border-border/60 active:scale-[0.98] transition-transform"
          >
            <ReceiptText className="size-[22px] text-primary" />
            <span className="flex-1 text-[13px] font-medium text-foreground">
              {activeOrders} active {activeOrders === 1 ? 'order' : 'orders'}
            </span>
            <ChevronRight className="size-[20px] text-muted-foreground" />
          </Link>
        </div>
      )}

      <Storefront data={data} filters={filters} />
    </div>
  )
}
