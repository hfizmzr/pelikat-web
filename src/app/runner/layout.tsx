'use client'

import type { LucideIcon } from "lucide-react"
import { Activity, House, Search, Shield, User } from "lucide-react"
import { useEffect, useState } from 'react'
import { useRouter, usePathname } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { getUserRole } from '@/lib/auth/requireRole'
import { PWAInstallPrompt } from '@/components/pwa/install-prompt'
import { KeepOwnPages } from '@/components/pwa/keep-own-pages'
import { Toaster } from '@/components/ui/sonner'
import Link from 'next/link'

function BottomNavLink({
  href,
  icon: Icon,
  label,
  active,
}: {
  href: string
  icon: LucideIcon
  label: string
  active: boolean
}) {
  return (
    <Link
      href={href}
      aria-current={active ? 'page' : undefined}
      className="group flex min-h-[52px] flex-1 flex-col items-center gap-1 text-[13px] leading-4 font-medium text-muted-foreground outline-none transition-colors hover:text-foreground aria-[current=page]:font-bold aria-[current=page]:text-foreground"
    >
      <span className="flex h-8 w-full max-w-[60px] items-center justify-center rounded-full transition-colors group-hover:bg-muted group-focus-visible:ring-[3px] group-focus-visible:ring-ring/50 group-aria-[current=page]:bg-secondary group-aria-[current=page]:text-secondary-foreground">
        <Icon aria-hidden="true" className="size-[21px]" strokeWidth={active ? 2.4 : 1.8} />
      </span>
      {label}
    </Link>
  )
}

const NAV_ITEMS = [
  { href: '/runner', icon: House, label: 'Home' },
  { href: '/runner/events', icon: Search, label: 'Explore' },
  { href: '/runner/run-log', icon: Activity, label: 'Activity' },
  { href: '/runner/badges', icon: Shield, label: 'Badges' },
  { href: '/runner/profile', icon: User, label: 'Profile' },
] as const

export default function RunnerLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const router = useRouter()
  const pathname = usePathname()
  const supabase = createClient()

  // Standalone-PWA gate. Release default: DISABLED (env flag must be set
  // explicitly to 'true' to activate); flip in the deploy env when shipping.
  const pwaGateEnabled = process.env.NEXT_PUBLIC_PWA_GATE === 'true'
  const [isStandalone, setIsStandalone] = useState<boolean | null>(null)

  useEffect(() => {
    async function checkRole() {
      const { data: { user } } = await supabase.auth.getUser()
      const role = getUserRole(user)

      if (role !== 'runner') {
        router.push('/')
      }
    }
    checkRole()
  }, [router, supabase])

  useEffect(() => {
    if (!pwaGateEnabled) return
    // Detect standalone PWA mode
    const navWithStandalone = navigator as Navigator & { standalone?: boolean }
    setIsStandalone(
      window.matchMedia('(display-mode: standalone)').matches ||
      ('standalone' in navigator && !!navWithStandalone.standalone)
    )
  }, [pwaGateEnabled])

  // Show nothing while checking display mode to avoid flicker
  if (pwaGateEnabled && isStandalone === null) return null

  // If not standalone, force the installation prompt
  if (pwaGateEnabled && !isStandalone) {
    return <PWAInstallPrompt />
  }

  const hideBottomNav = pathname.startsWith('/runner/run-log/track')

  return (
    <div className="min-h-dvh bg-background flex justify-center overflow-hidden font-sans">
      <div className="flex flex-col w-full max-w-md h-[100dvh] bg-background overscroll-none select-none relative sm:border-x sm:border-border/60">
        {/* Main scrollable content area - padded for bottom nav */}
        <main className={`flex-1 overflow-y-auto overflow-x-hidden ${hideBottomNav ? '' : 'scroll-pb-24 pb-24'}`}>{children}</main>

        {/* Docked bottom nav (hidden during full-screen GPS tracking) */}
        {!hideBottomNav && (
          <nav aria-label="Main" className="absolute inset-x-0 bottom-0 z-50 bg-card pb-[env(safe-area-inset-bottom)]">
            <div className="flex px-2 pt-2.5 pb-2">
              {NAV_ITEMS.map((item) => {
                const active =
                  pathname === item.href ||
                  (item.href !== '/runner' && pathname.startsWith(item.href))
                return (
                  <BottomNavLink
                    key={item.href}
                    href={item.href}
                    icon={item.icon}
                    label={item.label}
                    active={active}
                  />
                )
              })}
            </div>
          </nav>
        )}
      </div>
      <KeepOwnPages />
      <Toaster richColors position="top-center" />
    </div>
  )
}
