'use client'

import { BellOff, BellRing, LoaderCircle, Share, Smartphone } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { createClient } from '@/lib/supabase/client'
import {
  disablePush,
  enablePush,
  getActiveRegistration,
  getCurrentSubscription,
  getPushSupport,
  type PushSupport,
} from '@/lib/notifications/push-client'

type State =
  | { kind: 'loading' }
  | { kind: Exclude<PushSupport, 'supported'> }
  | { kind: 'no-worker' }
  | { kind: 'denied' }
  | { kind: 'ready'; subscribed: boolean }

/** FR-31: per-device push opt-in on the runner's notification page. */
export function PushSettingsCard() {
  const [state, setState] = useState<State>({ kind: 'loading' })
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      const support = getPushSupport()
      let next: State
      if (support !== 'supported') next = { kind: support }
      else if (Notification.permission === 'denied') next = { kind: 'denied' }
      else if (!(await getActiveRegistration())) next = { kind: 'no-worker' }
      else next = { kind: 'ready', subscribed: !!(await getCurrentSubscription()) }
      if (!cancelled) setState(next)
    })()
    return () => {
      cancelled = true
    }
  }, [])

  const toggle = async () => {
    if (state.kind !== 'ready') return
    setBusy(true)
    const supabase = createClient()
    try {
      if (state.subscribed) {
        await disablePush(supabase)
        setState({ kind: 'ready', subscribed: false })
        toast.success('Push notifications turned off for this device')
      } else {
        await enablePush(supabase)
        setState({ kind: 'ready', subscribed: true })
        toast.success('Push notifications are on for this device')
      }
    } catch (err) {
      if (Notification.permission === 'denied') setState({ kind: 'denied' })
      toast.error(err instanceof Error ? err.message : 'Could not update push notifications')
    } finally {
      setBusy(false)
    }
  }

  const sendTest = async () => {
    setBusy(true)
    const { error } = await createClient().rpc('send_test_notification')
    setBusy(false)
    if (error) toast.error(error.message)
    else toast.success('Test sent — it should arrive in a few seconds')
  }

  const on = state.kind === 'ready' && state.subscribed
  return (
    <section className="flex flex-col gap-4 rounded-3xl bg-card p-5">
      <div className="flex items-start gap-3.5">
        <span
          aria-hidden="true"
          className="flex size-11 shrink-0 items-center justify-center rounded-[14px] bg-secondary text-secondary-foreground"
        >
          {on ? <BellRing className="size-5" /> : <Smartphone className="size-5" />}
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="font-semibold">Push notifications</h2>
          <p className="mt-0.5 text-sm text-pretty text-muted-foreground">{describe(state)}</p>
        </div>
      </div>

      {state.kind === 'ios-needs-install' && (
        <ol className="flex flex-col gap-2 text-sm text-muted-foreground">
          <li className="flex items-center gap-1.5">
            1. Tap <Share className="size-4 text-foreground" aria-label="Share" /> in Safari
          </li>
          <li>2. Choose &ldquo;Add to Home Screen&rdquo;</li>
          <li>3. Open Pelikat from your home screen and come back here</li>
        </ol>
      )}

      {state.kind === 'ready' && (
        <div className="flex gap-2">
          <Button variant={on ? 'secondary' : 'default'} onClick={toggle} disabled={busy} className="flex-1">
            {busy ? <LoaderCircle className="animate-spin" /> : on ? <BellOff /> : <BellRing />}
            {on ? 'Turn off' : 'Turn on'}
          </Button>
          {on && (
            <Button variant="outline" onClick={sendTest} disabled={busy}>
              Send test
            </Button>
          )}
        </div>
      )}
    </section>
  )
}

function describe(state: State): string {
  switch (state.kind) {
    case 'loading':
      return 'Checking this device…'
    case 'ready':
      return state.subscribed
        ? 'On for this device. You’ll get registration, results and organizer updates.'
        : 'Get registration, results and organizer updates on this device, even when the app is closed.'
    case 'ios-needs-install':
      return 'On iPhone and iPad (iOS 16.4+), push notifications work once Pelikat is added to your home screen.'
    case 'denied':
      return 'Notifications are blocked for Pelikat. Allow them in your browser or device settings, then reload.'
    case 'no-worker':
      return 'The offline app isn’t active yet. Reload the page, or install Pelikat to your home screen.'
    case 'not-configured':
      return 'Push notifications aren’t set up on this server yet.'
    case 'unsupported':
      return 'This browser doesn’t support push notifications. Try Chrome on Android, or Safari from the home screen on iOS.'
  }
}
