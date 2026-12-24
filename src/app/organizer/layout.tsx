'use client'

import { Monitor, Plus } from "lucide-react"
import { useEffect } from 'react'
import Link from 'next/link'
import { useRouter, usePathname } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { getUserRole } from '@/lib/auth/requireRole'
import { OrganizerSidebar, OrganizerMobileNav } from '@/components/layout/organizer-sidebar'
import { NotificationBell } from '@/components/notifications/notification-bell'
import { KeepOwnPages } from '@/components/pwa/keep-own-pages'
import { Toaster } from '@/components/ui/sonner'
import { ThemeToggle } from '@/components/theme-toggle'
import { BrandLink } from '@/components/brand-mark'
import { Button } from '@/components/ui/button'

export default function OrganizerLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const router = useRouter()
  const pathname = usePathname()
  const supabase = createClient()

  const showSidebar =
    !pathname.startsWith('/organizer/account-inactive') &&
    !pathname.startsWith('/organizer/mobile')

  useEffect(() => {
    // These pages have no phone version, and their visitors may not enter the
    // console: from there they would only end up on /login or back here.
    if (pathname.startsWith('/organizer/apply') || pathname.startsWith('/organizer/account-inactive')) return
    // Detect standalone PWA mode
    const navWithStandalone = navigator as Navigator & { standalone?: boolean }
    const isStandalone = window.matchMedia('(display-mode: standalone)').matches || ('standalone' in navigator && !!navWithStandalone.standalone)
    // These event tool pages (check-in / registrations / leaderboard /
    // categories / photos) are desktop routes the mobile PWA console links to on
    // purpose — bouncing them back to the mobile shell made every console
    // tool button on an installed PWA return to the mobile home.
    const isEventToolPath =
      /^\/organizer\/events\/[^/]+\/(checkin|registrations|leaderboard|categories|photos)$/.test(pathname)
    // Going back from an event tool lands on the phone's event list, not its home.
    const mobileHref = pathname.startsWith('/organizer/events') ? '/organizer/mobile/events' : '/organizer/mobile'
    if (isStandalone && !pathname.startsWith('/organizer/mobile') && !isEventToolPath) {
      router.replace(mobileHref)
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
      router.replace(mobileHref)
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
        if (!pathname.startsWith('/organizer/account-inactive')) {
          router.push('/organizer/account-inactive')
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
          <header className="sticky top-0 z-40 flex h-16 items-center justify-between gap-4 bg-background/95 px-4 backdrop-blur-md sm:px-6">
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
              <Button
                variant="outline"
                size="sm"
                onClick={() => window.localStorage.setItem('organizer_desktop_view', '1')}
                className="lg:hidden"
                aria-label="View desktop"
              >
                <Monitor />
                <span className="hidden sm:inline">View desktop</span>
              </Button>
              {/* Notifications inbox: same data source as the runner bell
              (notifications table, user-scoped RLS); links to the organizer
              inbox page instead of dead-spanning. */}
              <NotificationBell href="/organizer/notifications" />
              {/* Icon only on a phone, where the words push the bar off screen. */}
              <Button asChild className="ml-1 max-sm:size-11 max-sm:px-0 max-sm:has-[>svg]:px-0 sm:ml-2">
                <Link href="/organizer/events/new" aria-label="Create event">
                  <Plus />
                  <span className="max-sm:hidden">Create event</span>
                </Link>
              </Button>
            </div>
          </header>
        )}

        <main className="flex-1 overflow-y-auto overflow-x-hidden">
          {children}
        </main>
      </div>

      <KeepOwnPages />
      <Toaster richColors position="bottom-right" />
    </div>
  )
}