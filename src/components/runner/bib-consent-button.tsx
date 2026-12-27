'use client'

import { useSyncExternalStore } from 'react'
import Link from 'next/link'
import { Users } from 'lucide-react'
import { Button } from '@/components/ui/button'

function subscribeOnlineStatus(callback: () => void) {
  window.addEventListener('online', callback)
  window.addEventListener('offline', callback)
  return () => {
    window.removeEventListener('online', callback)
    window.removeEventListener('offline', callback)
  }
}

export function BibConsentButton({ href }: { href: string }) {
  // Server snapshot returns true so SSR prerender emits the Link and avoids hydration mismatch.
  const online = useSyncExternalStore(
    subscribeOnlineStatus,
    () => navigator.onLine,
    () => true
  )

  if (online) {
    return (
      <Button asChild variant="outline" size="lg">
        <Link href={href}>
          <Users aria-hidden="true" />
          Generate proxy collection code
        </Link>
      </Button>
    )
  }

  return (
    <div className="flex flex-col gap-1.5">
      <Button type="button" variant="outline" size="lg" disabled>
        <Users aria-hidden="true" />
        Generate proxy collection code
      </Button>
      <p className="text-center text-sm text-muted-foreground">
        Requires an internet connection
      </p>
    </div>
  )
}
