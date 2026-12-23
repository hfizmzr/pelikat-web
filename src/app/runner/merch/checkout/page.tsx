import type { Metadata } from 'next'
import { TopBar } from '@/components/app/top-bar'
import { createClient } from '@/lib/supabase/server'
import { getCheckoutData } from '@/components/merch/store/queries'
import { Checkout } from '@/components/merch/store/checkout'

export const metadata: Metadata = {
  title: 'Checkout - Pelikat',
  description: 'Review your cart and pay',
}

export default async function RunnerMerchCheckoutPage() {
  const supabase = await createClient()
  const data = await getCheckoutData(supabase)

  return (
    <div className="flex w-full flex-col pb-6">
      <TopBar title="Checkout" href="/runner/merch" backLabel="Back to the store" />
      <Checkout data={data} />
    </div>
  )
}
