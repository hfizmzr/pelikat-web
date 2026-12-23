import { CircleAlert, Plus, Shirt, Store } from "lucide-react"
import type { Metadata } from 'next'
import { createClient } from '@/lib/supabase/server'
import { EmptyState } from '@/components/app/empty-state'
import { PageHeader } from '@/components/app/page-header'
import { StatTile } from '@/components/app/stat-tile'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { MerchEventPicker } from '@/components/merch/event-picker'
import { ProductFormDialog } from '@/components/merch/product-form-dialog'
import { ProductGrid } from '@/components/merch/product-grid'
import { InventoryTable } from '@/components/merch/inventory-table'
import { OrderTable } from '@/components/merch/order-table'
import { SalesSummary } from '@/components/merch/sales-summary'
import {
  getMerchHubData,
  getOrganizerMerchEvents,
  merchScopeValue,
  pickMerchScope,
} from '@/components/merch/queries'
import { formatRM, stockLevel } from '@/lib/merch'

export const metadata: Metadata = {
  title: 'Merch - Pelikat',
  description: 'Manage event merchandise, stock, orders and sales',
}

const TABS = ['products', 'inventory', 'orders', 'sales'] as const
type Tab = (typeof TABS)[number]

// All four fit on a phone without scrolling.
const TAB_CLASS = 'max-sm:gap-1 max-sm:px-2.5'

export default async function OrganizerMerchPage({
  searchParams,
}: {
  searchParams: Promise<{ event?: string; tab?: string }>
}) {
  const [params, supabase] = await Promise.all([searchParams, createClient()])
  const { data: { user } } = await supabase.auth.getUser()
  const organizerId = user?.app_metadata?.organizer_id as string | undefined

  const initialTab: Tab = TABS.includes(params.tab as Tab) ? (params.tab as Tab) : 'products'

  if (!organizerId) {
    return (
      <div className="mx-auto w-full max-w-[1440px] px-4 pt-2 pb-8 sm:px-6">
        <EmptyState icon={Store} title="Organizer account required">
          Sign in with an organizer account to list merchandise.
        </EmptyState>
      </div>
    )
  }

  const events = await getOrganizerMerchEvents(supabase, organizerId)
  const scope = pickMerchScope(events, params.event)
  // New products default to the event being viewed
  const defaultEventId = scope.kind === 'event' ? scope.event.id : null

  const [{ products, orders, sales, paidOrders, pendingOrders, error }, merchFeeSettingRes] =
    await Promise.all([
      getMerchHubData(supabase, organizerId, scope),
      supabase
        .from('platform_settings')
        .select('value')
        .eq('key', 'default_merch_fee_pct')
        .maybeSingle(),
    ])
  const defaultMerchFeePct = Number(
    (merchFeeSettingRes?.data as { value?: unknown } | null)?.value ?? 5,
  )

  const stockAlerts = products.reduce(
    (sum, p) => sum + p.merch_variants.filter((v) => stockLevel(v.stock, p.low_stock_threshold) !== 'ok').length,
    0
  )
  const toFulfil = orders.filter((o) => o.status === 'confirmed').length
  const emptyHint =
    scope.kind === 'event'
      ? `Add finisher tees, caps and tumblers for ${scope.event.name}. Runners collect them at REPC or get them delivered.`
      : 'Add merch to the Pelikat marketplace. Sell it with an event for REPC pickup, or on its own with delivery.'
  const revenue = sales.reduce((sum, s) => sum + s.revenue, 0)

  const addProductButton = (
    <ProductFormDialog
      events={events}
      defaultEventId={defaultEventId}
      organizerId={organizerId}
      trigger={
        <Button>
          <Plus aria-hidden="true" />
          Add product
        </Button>
      }
    />
  )

  return (
    <div className="mx-auto flex w-full max-w-[1440px] flex-col gap-5 px-4 pt-2 pb-8 sm:px-6">
      <PageHeader
        title="Merch"
        description="Sell in the Pelikat store. Runners collect at REPC, or you deliver."
        actions={
          // The full width of a phone, so both fit on one row.
          <div className="flex gap-2 max-sm:w-[calc(100vw-2rem)]">
            <MerchEventPicker events={events} value={merchScopeValue(scope)} />
            {addProductButton}
          </div>
        }
      />

      {error && (
        <div role="alert" className="flex items-start gap-3 rounded-2xl bg-destructive/10 p-4 text-destructive">
          <CircleAlert aria-hidden="true" className="mt-0.5 size-5 shrink-0" />
          <div className="min-w-0">
            <p className="font-semibold">Could not load all merch data</p>
            <p className="text-sm wrap-break-word">{error.message}</p>
          </div>
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="Products" value={products.length.toLocaleString()} />
        <StatTile
          label="Low stock"
          value={stockAlerts.toLocaleString()}
          className={stockAlerts > 0 ? 'bg-attention text-attention-foreground [&_p]:text-inherit' : undefined}
        />
        <StatTile label="Orders to fulfil" value={toFulfil.toLocaleString()} />
        <StatTile label="Revenue" value={formatRM(revenue)} compact />
      </div>

      <Tabs defaultValue={initialTab} className="gap-4">
        <TabsList>
          <TabsTrigger value="products" className={TAB_CLASS}>Products</TabsTrigger>
          <TabsTrigger value="inventory" className={TAB_CLASS}>
            Inventory
            {stockAlerts > 0 && <span className="tabular-nums opacity-80">{stockAlerts}</span>}
          </TabsTrigger>
          <TabsTrigger value="orders" className={TAB_CLASS}>
            Orders
            {toFulfil > 0 && <span className="tabular-nums opacity-80">{toFulfil}</span>}
          </TabsTrigger>
          <TabsTrigger value="sales" className={TAB_CLASS}>Sales</TabsTrigger>
        </TabsList>

        <TabsContent value="products">
          {products.length > 0 ? (
            <ProductGrid
              products={products}
              events={events}
              organizerId={organizerId}
              defaultMerchFeePct={defaultMerchFeePct}
            />
          ) : (
            <EmptyState icon={Shirt} title="No merch yet" action={addProductButton}>
              {emptyHint}
            </EmptyState>
          )}
        </TabsContent>

        <TabsContent value="inventory">
          <InventoryTable products={products} />
        </TabsContent>

        <TabsContent value="orders">
          <OrderTable orders={orders} />
        </TabsContent>

        <TabsContent value="sales">
          <SalesSummary sales={sales} paidOrders={paidOrders} pendingOrders={pendingOrders} />
        </TabsContent>
      </Tabs>
    </div>
  )
}
