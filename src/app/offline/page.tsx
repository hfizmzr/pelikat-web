import type { Metadata } from 'next'
import { WifiOff } from 'lucide-react'
import { OfflineActions } from '@/components/pwa/offline-actions'

export const metadata: Metadata = {
  title: 'You are offline - Pelikat',
}

/**
 * Shown by the service worker (src/app/sw.ts) in place of any page that can't
 * load without a connection. The address stays the one the person wanted.
 */
export default function OfflinePage() {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center gap-6 px-5 py-10">
      <div className="flex flex-col items-center text-center">
        <span className="mb-4 flex size-14 items-center justify-center rounded-2xl bg-secondary text-secondary-foreground">
          <WifiOff aria-hidden="true" className="size-6" />
        </span>
        <h1 className="text-[28px] leading-tight font-semibold tracking-tight">You’re offline</h1>
        <p className="mt-2 text-[15px] text-pretty text-muted-foreground">
          This page needs a connection. It opens by itself once you’re back online.
        </p>
      </div>
      <OfflineActions />
    </main>
  )
}
