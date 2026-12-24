'use client'

import { useEffect, useState } from 'react'

/**
 * Keeps the screen on while `active`. The browser drops the lock when the page
 * is hidden, so it is taken again when the page comes back.
 * Returns false when the phone refuses, cannot do it or stops doing it, null
 * while unknown.
 */
export function useScreenWakeLock(active: boolean): boolean | null {
  const [held, setHeld] = useState<boolean | null>(null)

  useEffect(() => {
    if (!active) return
    let stopped = false
    let lock: WakeLockSentinel | null = null

    const take = async () => {
      if (document.visibilityState !== 'visible') return
      try {
        const next = await navigator.wakeLock.request('screen')
        if (stopped) {
          void next.release()
          return
        }
        const old = lock
        lock = next
        void old?.release()
        next.addEventListener('release', () => {
          // The phone took it back while the page is open, for example on low battery.
          if (!stopped && lock === next && document.visibilityState === 'visible') setHeld(false)
        })
        setHeld(true)
      } catch {
        // No support, or refused, for example in battery saver.
        if (!stopped) setHeld(false)
      }
    }

    void take()
    document.addEventListener('visibilitychange', take)
    return () => {
      stopped = true
      document.removeEventListener('visibilitychange', take)
      void lock?.release()
    }
  }, [active])

  return held
}
