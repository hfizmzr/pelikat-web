import { Package, ShoppingBag, TriangleAlert } from "lucide-react"
import { createClient } from '@/lib/supabase/server'
import { OrderTable } from '@/components/merch/order-table'
import { getMerchHubData } from '@/components/merch/queries'
import { formatRM, stockLevel, variantLabel } from '@/lib/merch'

function MobileHeader({ alerts }: { alerts?: number }) {
  return (
    <header className="sticky top-0 z-40 bg-background/90 backdrop-blur-xl border-b border-border/40 px-5 pt-safe">
      <div className="h-14 flex items-center justify-between">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="text-[16px] font-medium text-foreground">Merch</span>
          {alerts ? (
            <span className="px-1.5 py-0.5 rounded-full text-[11px] font-medium bg-warning/20 text-warning">
              {alerts} low stock
            </span>
          ) : null}
        </div>
      </div>
    </header>
  )
}

export default async function OrganizerMobileMerchPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  const organizerId = user?.app_metadata?.organizer_id as string | undefined

  if (!organizerId) {
    return (
      <div className="flex flex-col min-h-dvh bg-background">
        <MobileHeader />
        <div className="flex flex-col items-center justify-center flex-1 py-16 text-muted-foreground">
          <ShoppingBag className="size-[48px] mb-3" />
          <p className="text-[14px] font-medium">Organizer account required</p>
          <p className="text-[12px] mt-1">Sign in as an organizer to view merch orders</p>
        </div>
      </div>
    )
  }

  const { products, orders, sales } = await getMerchHubData(supabase, organizerId)

  const lowStock = products.flatMap((p) =>
    p.merch_variants
      .filter((v) => stockLevel(v.stock, p.low_stock_threshold) !== 'ok')
      .map((v) => ({ id: v.id, name: p.name, variant: variantLabel(v), stock: v.stock }))
  )
  const revenue = sales.reduce((sum, s) => sum + s.revenue, 0)
  const toFulfil = orders.filter((o) => o.status === 'confirmed').length
  const readyCount = orders.filter((o) => o.status === 'ready').length

  return (
    <div className="flex flex-col w-full bg-background min-h-dvh">
      <MobileHeader alerts={lowStock.length} />

      <div className="flex flex-col px-4 py-4 space-y-5">
        {/* Summary */}
        <div className="grid grid-cols-3 gap-2">
          {[
            { label: 'To fulfil', value: toFulfil },
            { label: 'Ready', value: readyCount },
            { label: 'Revenue', value: formatRM(revenue) },
          ].map((s) => (
            <div key={s.label} className="rounded-xl bg-card p-3 border border-border/40">
              <div className="text-[11px] text-muted-foreground font-medium">{s.label}</div>
              <div className="text-[18px] font-medium text-foreground mt-1 truncate tabular-nums">{s.value}</div>
            </div>
          ))}
        </div>

        {/* Low stock */}
        {lowStock.length > 0 && (
          <section className="rounded-xl bg-warning/5 border border-warning/20 p-3">
            <div className="flex items-center gap-2 mb-2">
              <TriangleAlert className="size-[16px] text-warning" />
              <span className="text-[12px] font-medium text-warning">Low or sold out</span>
            </div>
            <div className="flex flex-col gap-1.5">
              {lowStock.map((item) => (
                <div key={item.id} className="flex items-center justify-between text-[12px]">
                  <span className="text-foreground truncate">
                    {item.name} <span className="text-muted-foreground">· {item.variant}</span>
                  </span>
                  <span className={`font-medium ${item.stock === 0 ? 'text-destructive' : 'text-warning'}`}>
                    {item.stock === 0 ? 'Sold out' : item.stock}
                  </span>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Orders */}
        <section>
          <h2 className="text-[12px] font-medium text-muted-foreground mb-3">Orders</h2>
          {products.length === 0 && orders.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-12 text-muted-foreground">
              <Package className="size-[48px] mb-3" />
              <p className="text-[14px] font-medium">No merchandise yet</p>
              <p className="text-[12px] mt-1">Add products from the web organizer console</p>
            </div>
          ) : (
            <OrderTable orders={orders} />
          )}
        </section>
      </div>
    </div>
  )
}
