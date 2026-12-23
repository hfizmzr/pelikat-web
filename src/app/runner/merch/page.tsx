import { ReceiptText } from "lucide-react"
import Link from 'next/link'
import type { Metadata } from 'next'
import { ListRow } from '@/components/app/list-row'
import { TopBar } from '@/components/app/top-bar'
import { Button } from '@/components/ui/button'
import { createClient } from '@/lib/supabase/server'
import { getMarketplaceData, type MarketplaceFilters } from '@/components/merch/store/queries'
import { Storefront } from '@/components/merch/store/storefront'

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
    <div className="flex w-full flex-col pb-6">
      <TopBar
        href="/runner"
        backLabel="Back to home"
        title="Merch store"
        description="From every Pelikat organizer"
        action={
          <Button asChild variant="ghost" size="icon">
            <Link href="/runner/merch/orders" aria-label="My merch orders">
              <ReceiptText aria-hidden="true" className="size-5" />
            </Link>
          </Button>
        }
      />

      {(activeOrders ?? 0) > 0 && (
        <div className="mx-5 mt-3 rounded-3xl bg-card p-2">
          <ListRow
            icon={ReceiptText}
            title={`${activeOrders} active ${activeOrders === 1 ? 'order' : 'orders'}`}
            description="See status and details"
            href="/runner/merch/orders"
          />
        </div>
      )}

      <Storefront data={data} filters={filters} />
    </div>
  )
}
