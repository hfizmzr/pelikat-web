import type { Metadata } from 'next'
import { createClient } from '@/lib/supabase/server'
import { getCheckoutData } from '@/components/merch/store/queries'
import { Checkout } from '@/components/merch/store/checkout'
import { StoreHeader } from '@/components/merch/store/store-ui'

export const metadata: Metadata = {
  title: 'Checkout - Pelikat',
  description: 'Review your cart and pay',
}

export default async function RunnerMerchCheckoutPage() {
  const supabase = await createClient()
  const data = await getCheckoutData(supabase)

  return (
    <div className="flex flex-col w-full min-h-full bg-background">
      <StoreHeader title="Checkout" backHref="/runner/merch" />
      <Checkout data={data} />
    </div>
  )
}
