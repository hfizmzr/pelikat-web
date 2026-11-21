'use client'

import { Monitor, Plus } from "lucide-react"
import { useEffect } from 'react'
import Link from 'next/link'
import { useRouter, usePathname } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { getUserRole } from '@/lib/auth/requireRole'
import { OrganizerSidebar, OrganizerMobileNav } from '@/components/layout/organizer-sidebar'
import { NotificationBell } from '@/components/notifications/notification-bell'
import { Toaster } from '@/components/ui/sonner'
import { ThemeToggle } from '@/components/theme-toggle'
import { BrandLink } from '@/components/brand-mark'

export default function OrganizerLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const router = useRouter()
  const pathname = usePathname()
  const supabase = createClient()

  const showSidebar =
    !pathname.startsWith('/organizer/subscription-expired') &&
    !pathname.startsWith('/organizer/payment') &&
    !pathname.startsWith('/organizer/mobile')

  useEffect(() => {
    // Detect standalone PWA mode
    const navWithStandalone = navigator as Navigator & { standalone?: boolean }
    const isStandalone = window.matchMedia('(display-mode: standalone)').matches || ('standalone' in navigator && !!navWithStandalone.standalone)
    // The four race-day tool pages (check-in / registrations / leaderboard /
    // categories) are desktop routes the mobile PWA console links to on
    // purpose — bouncing them back to the mobile shell made every console
    // tool button on an installed PWA return to the mobile home.
    const isEventToolPath =
      /^\/organizer\/events\/[^/]+\/(checkin|registrations|leaderboard|categories)$/.test(pathname)
    if (isStandalone && !pathname.startsWith('/organizer/mobile') && !isEventToolPath) {
      router.replace('/organizer/mobile')
      return
    }
    // Mobile web browsers (coarse pointer or mobile UA) get the same dedicated
    // mobile shell, unless the user opted out via the header's "View desktop"
    // control or opened a whitelisted race-day tool page.
    if (window.localStorage.getItem('organizer_desktop_view') === '1') return
    const isMobile =
      window.matchMedia('(pointer: coarse)').matches ||
      /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent)
    if (!isMobile || isEventToolPath) return
    if (!pathname.startsWith('/organizer/mobile')) {
      router.replace('/organizer/mobile')
    }
  }, [pathname, router])

  useEffect(() => {
    if (pathname.startsWith('/organizer/apply')) return
    async function checkRole() {
      let { data: { user } } = await supabase.auth.getUser()

      // getUser() with no stored session answers instantly from local
      // state, which can transiently race a client-side navigation
      // (cookie write / token refresh still settling) and report a
      // logged-in organizer as logged out. Confirm with one delayed
      // re-read before acting — a genuinely signed-out user still gets
      // redirected, just ~800ms later.
      if (!user) {
        await new Promise((resolve) => setTimeout(resolve, 800))
        const retry = await supabase.auth.getUser()
        user = retry.data.user
      }
      let role = getUserRole(user)

      // The access-token hook syncs app_metadata after it answers, so right
      // after a renewal the stored role can still read 'expired' for a
      // moment. organizers.is_active is the source of truth the hook uses.
      if (role === 'expired') {
        const { data: org } = await supabase
          .from('organizers')
          .select('is_active')
          .eq('id', user?.app_metadata?.organizer_id)
          .maybeSingle()
        if (org?.is_active) role = 'organizer'
      }

      if (role === 'expired') {
        if (
          !pathname.startsWith('/organizer/subscription-expired') &&
          !pathname.startsWith('/organizer/payment')
        ) {
          router.push('/organizer/subscription-expired')
        }
        return
      }

      if (role !== 'organizer') {
        // Non-organizers (including signed-out users) belong on /login,
        // never on the public homepage — same contract as the mobile
        // organizer layout (src/app/organizer/mobile/layout.tsx).
        router.push('/login')
        return
      }

      const { data: org } = await supabase
        .from('organizers')
        .select('sub_expires_at')
        .eq('id', user?.app_metadata?.organizer_id)
        .maybeSingle()

      if (org && !org.sub_expires_at && !pathname.startsWith('/organizer/payment')) {
        router.push('/organizer/payment')
      }
    }
    checkRole()
  }, [router, supabase, pathname])

  if (pathname.startsWith('/organizer/apply')) {
    // Public page: no console chrome, but keep a way back to the homepage.
    return (
      <div className="min-h-dvh bg-background">
        <header className="flex h-14 items-center px-4 sm:px-8">
          <BrandLink />
        </header>
        {children}
      </div>
    )
  }

  return (
    <div className="flex min-h-dvh bg-background">
      {/* Sidebar */}
      {showSidebar && (
        <div className="hidden lg:sticky lg:top-0 lg:h-dvh lg:flex lg:flex-col shrink-0">
          <OrganizerSidebar />
        </div>
      )}

      {/* Main content */}
      <div className="flex flex-1 flex-col min-w-0">
        {showSidebar && (
          <header className="sticky top-0 z-40 flex h-14 items-center justify-between gap-4 border-b border-border bg-background/95 px-4 backdrop-blur-md sm:px-6">
            <div className="flex items-center gap-2 lg:hidden">
              <OrganizerMobileNav />
              {/* Sidebar (and its logo) is hidden below lg: keep the mark in the bar. */}
              <BrandLink href="/organizer" label="Organizer dashboard" wordmark={false} />
            </div>
            <div className="flex-1" />
            <div className="flex items-center gap-1">
              <ThemeToggle />
              {/* Mobile users who land on a desktop organizer page (race-day
              tool pages are never auto-redirected) can pin the desktop view
              for this device; the layout's redirect effect re-checks the flag
              on every navigation. Hidden ≥ lg where the layout is desktop. */}
              <button
                type="button"
                onClick={() => window.localStorage.setItem('organizer_desktop_view', '1')}
                className="flex h-9 items-center gap-1.5 rounded-lg border border-border px-3 text-[13px] text-muted-foreground transition-colors hover:text-foreground lg:hidden"
                aria-label="Keep using the desktop organizer view on this device"
              >
                <Monitor className="size-4" strokeWidth={2} />
                <span>View desktop</span>
              </button>
              {/* Notifications inbox: same data source as the runner bell
              (notifications table, user-scoped RLS); links to the organizer
              inbox page instead of dead-spanning. */}
              <NotificationBell href="/organizer/notifications" />
              <Link
                href="/organizer/events/new"
                className="ml-2 flex h-9 items-center gap-1.5 rounded-lg bg-primary px-3.5 text-[14px] font-medium text-primary-foreground transition-[opacity,transform] hover:opacity-90 active:scale-[0.98]"
              >
                <Plus className="size-4" strokeWidth={2} />
                <span>Create event</span>
              </Link>
            </div>
          </header>
        )}

        <main className="flex-1 overflow-y-auto overflow-x-hidden">
          {children}
        </main>
      </div>

      <Toaster richColors position="bottom-right" />
    </div>
  )
}