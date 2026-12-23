import { Lock, Package, TriangleAlert } from "lucide-react"
import Link from 'next/link'
import { createClient } from '@/lib/supabase/server'
import { EmptyState } from '@/components/app/empty-state'
import { StatTile } from '@/components/app/stat-tile'
import { MobileHeader } from '@/components/organizer/mobile-parts'
import { Button } from '@/components/ui/button'
import { StatusTag } from '@/components/ui/status-tag'
import { MerchEventPicker } from '@/components/merch/event-picker'
import { OrderTable } from '@/components/merch/order-table'
import {
  getMerchHubData,
  getOrganizerMerchEvents,
  merchScopeValue,
  pickMerchScope,
} from '@/components/merch/queries'
import { formatRM, stockLevel, variantLabel } from '@/lib/merch'

export default async function OrganizerMobileMerchPage({
  searchParams,
}: {
  searchParams: Promise<{ event?: string }>
}) {
  const [params, supabase] = await Promise.all([searchParams, createClient()])
  const { data: { user } } = await supabase.auth.getUser()
  const organizerId = user?.app_metadata?.organizer_id as string | undefined

  if (!organizerId) {
    return (
      <div className="flex w-full flex-col">
        <MobileHeader title="Merch" />
        <div className="px-4 pt-2 pb-8">
          <EmptyState icon={Lock} title="Organizer account required" />
        </div>
      </div>
    )
  }

  const events = await getOrganizerMerchEvents(supabase, organizerId)
  const scope = pickMerchScope(events, params.event)
  const subtitle =
    scope.kind === 'event' ? scope.event.name : scope.kind === 'store' ? 'Store-wide merch' : 'All merch'

  const { products, orders, sales } = await getMerchHubData(supabase, organizerId, scope)

  const lowStock = products.flatMap((p) =>
    p.merch_variants
      .filter((v) => stockLevel(v.stock, p.low_stock_threshold) !== 'ok')
      .map((v) => ({ id: v.id, name: p.name, variant: variantLabel(v), stock: v.stock }))
  )
  const revenue = sales.reduce((sum, s) => sum + s.revenue, 0)
  const toFulfil = orders.filter((o) => o.status === 'confirmed').length
  const readyCount = orders.filter((o) => o.status === 'ready' || o.status === 'shipped').length

  return (
    <div className="flex w-full flex-col">
      <MobileHeader
        title="Merch"
        description={subtitle}
        action={
          lowStock.length > 0 && (
            <StatusTag tone="warning" icon={TriangleAlert}>{lowStock.length} low stock</StatusTag>
          )
        }
      />

      <div className="flex flex-col gap-5 px-4 pt-2 pb-8">
        <div className="flex">
          <MerchEventPicker events={events} value={merchScopeValue(scope)} />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <StatTile label="To fulfil" value={toFulfil} />
          <StatTile label="Ready / shipped" value={readyCount} />
          <StatTile compact label="Revenue" value={formatRM(revenue)} className="col-span-2" />
        </div>

        {lowStock.length > 0 && (
          <section aria-labelledby="low-stock" className="rounded-3xl bg-attention p-5 text-attention-foreground">
            <h2 id="low-stock" className="flex items-center gap-2 font-semibold">
              <TriangleAlert aria-hidden="true" className="size-5 shrink-0" />
              Low or sold out
            </h2>
            <ul className="mt-2 flex flex-col">
              {lowStock.map((item) => (
                <li key={item.id} className="flex items-baseline justify-between gap-3 py-1.5 text-sm">
                  <span className="min-w-0 wrap-break-word">
                    {item.name} · {item.variant}
                  </span>
                  <span className="shrink-0 font-semibold tabular-nums">{item.stock === 0 ? 'Sold out' : `${item.stock} left`}</span>
                </li>
              ))}
            </ul>
          </section>
        )}

        <section aria-labelledby="merch-orders">
          <h2 id="merch-orders" className="mb-3 text-lg leading-snug font-semibold">Orders</h2>
          {products.length === 0 && orders.length === 0 ? (
            <EmptyState
              icon={Package}
              title="No merchandise yet"
              action={
                <Button asChild>
                  <Link href="/organizer/merch">Manage merch</Link>
                </Button>
              }
            >
              Add products from the full organizer view
            </EmptyState>
          ) : (
            <OrderTable orders={orders} />
          )}
        </section>
      </div>
    </div>
  )
}
