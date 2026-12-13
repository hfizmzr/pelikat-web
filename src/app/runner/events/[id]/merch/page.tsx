import { redirect } from 'next/navigation'

// 098: merch is sold in one marketplace; an event's merch is a filter on it.
export default async function RunnerEventMerchPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  redirect(`/runner/merch?event=${encodeURIComponent(id)}`)
}
