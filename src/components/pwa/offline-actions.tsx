'use client'

import { useEffect, useState } from 'react'
import { ChevronRight, QrCode, RotateCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { listSavedBibs, type SavedBib } from '@/lib/bib-cache'

const RETRY_MS = 5000

/** HEAD, because the service worker only answers GET and could reply from its cache. */
async function siteAnswers() {
  try {
    const response = await fetch('/manifest.json', {
      method: 'HEAD',
      cache: 'no-store',
      signal: AbortSignal.timeout(RETRY_MS),
    })
    return response.ok && !response.redirected
  } catch {
    return false
  }
}

/**
 * What still works without a connection: the bibs saved on this phone. Opens the
 * wanted page once the site answers again. The browser's "online" event is not
 * enough for that: a phone can be connected to a network that has no internet.
 */
export function OfflineActions() {
  const [bibs, setBibs] = useState<SavedBib[]>([])

  useEffect(() => {
    let current = true
    void listSavedBibs().then((saved) => {
      if (current) setBibs(saved)
    })
    return () => {
      current = false
    }
  }, [])

  useEffect(() => {
    let current = true
    let checking = false
    const check = async () => {
      if (checking || document.hidden) return
      checking = true
      const answers = await siteAnswers()
      checking = false
      if (current && answers) window.location.reload()
    }
    const timer = setInterval(check, RETRY_MS)
    document.addEventListener('visibilitychange', check)
    return () => {
      current = false
      clearInterval(timer)
      document.removeEventListener('visibilitychange', check)
    }
  }, [])

  return (
    <>
      {bibs.length > 0 && (
        <section aria-labelledby="saved-bibs" className="flex flex-col gap-2.5">
          <h2 id="saved-bibs" className="text-lg leading-snug font-semibold">Saved on this phone</h2>
          <ul className="rounded-3xl bg-card p-2">
            {bibs.map((bib) => (
              <li key={bib.path}>
                {/* A full page load on purpose: the saved copy is a whole page. */}
                <a
                  href={bib.path}
                  className="flex min-h-[60px] items-center gap-3.5 rounded-2xl px-3 py-1.5 outline-none transition-colors hover:bg-muted focus-visible:ring-[3px] focus-visible:ring-ring/50"
                >
                  <span
                    aria-hidden="true"
                    className="flex size-11 shrink-0 items-center justify-center rounded-[14px] bg-secondary text-secondary-foreground"
                  >
                    <QrCode className="size-5" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold wrap-break-word">{bib.eventName}</span>
                    <span className="block text-[13px] text-muted-foreground">Bib with QR code</span>
                  </span>
                  <ChevronRight aria-hidden="true" className="size-[18px] shrink-0 text-muted-foreground" />
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}
      <Button size="lg" variant="secondary" onClick={() => window.location.reload()}>
        <RotateCw aria-hidden="true" />
        Try again
      </Button>
    </>
  )
}
