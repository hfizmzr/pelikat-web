'use client'

import type { LucideIcon } from "lucide-react"
import { Flag, Landmark, LayoutDashboard, LogOut, Menu, QrCode, Settings2, Shirt, Smartphone, TrendingUp, Users } from "lucide-react"
import { usePathname } from 'next/navigation'
import Link from 'next/link'
import { cn } from '@/lib/utils'
import { BrandLink } from '@/components/brand-mark'
import { clearSavedPages } from '@/lib/bib-cache'
import { createClient } from '@/lib/supabase/client'
import { useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import {
  Sheet,
  SheetContent,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/sheet'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'

const navItems = [
  { title: 'Overview', href: '/organizer', icon: LayoutDashboard, exact: true },
  { title: 'Events', href: '/organizer/events', icon: Flag },
  { title: 'Runners', href: '/organizer/runners', icon: Users },
  { title: 'Kit collection', href: '/organizer/repc', icon: QrCode },
  { title: 'Merch', href: '/organizer/merch', icon: Shirt },
  { title: 'Mobile console', href: '/organizer/mobile', icon: Smartphone },
  { title: 'Analytics', href: '/organizer/analytics', icon: TrendingUp },
  { title: 'Finance', href: '/organizer/financial', icon: Landmark },
  { title: 'Settings', href: '/organizer/settings', icon: Settings2 },
]

/** Check-in and kit inventory live under an event, but belong to Kit collection. */
const KIT_PAGE = /^\/organizer\/events\/[^/]+\/(checkin|repc)$/

function isCurrent(item: { href: string; exact?: boolean }, pathname: string) {
  if (KIT_PAGE.test(pathname)) return item.href === '/organizer/repc'
  return item.exact ? pathname === item.href : pathname.startsWith(item.href)
}

function NavItem({
  item,
  pathname,
}: {
  item: { title: string; href: string; icon: LucideIcon; exact?: boolean }
  pathname: string
}) {
  const isActive = isCurrent(item, pathname)

  return (
    <Link
      href={item.href}
      aria-current={isActive ? 'page' : undefined}
      className={cn(
        'flex min-h-12 shrink-0 items-center gap-3.5 rounded-full px-4 text-[15px] outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50 forced-colors:aria-[current=page]:outline-2',
        isActive
          ? 'bg-sidebar-accent font-semibold text-sidebar-accent-foreground'
          : 'font-medium text-sidebar-foreground hover:bg-accent'
      )}
    >
      <item.icon className="size-5 shrink-0" strokeWidth={isActive ? 2.25 : 1.75} aria-hidden="true" />
      <span className="truncate">{item.title}</span>
    </Link>
  )
}

function SidebarContent({ pathname, headerClassName }: { pathname: string; headerClassName?: string }) {
  const supabase = createClient()
  const router = useRouter()
  const [orgName, setOrgName] = useState<string | null>(null)
  const [userName, setUserName] = useState<string>('Organizer')

  useEffect(() => {
    let cancelled = false
    async function fetchData() {
      let resolvedOrgName = 'My organization'
      try {
        const { data: { user } } = await supabase.auth.getUser()
        if (!user) return

        // Organizers have no runner profile; their name is on the account itself.
        const name = user.user_metadata?.full_name || user.email?.split('@')[0]
        if (!cancelled && name) setUserName(name)

        const orgId = user.app_metadata?.organizer_id
        if (orgId) {
          const { data: org } = await supabase
            .from('organizers')
            .select('name')
            .eq('id', orgId)
            .maybeSingle()
          if (org?.name) resolvedOrgName = org.name
        }
      } finally {
        if (!cancelled) setOrgName(resolvedOrgName)
      }
    }
    fetchData()
    return () => {
      cancelled = true
    }
  }, [supabase])

  const handleLogout = async () => {
    await supabase.auth.signOut()
    await clearSavedPages()
    router.push('/login?switchAccount=1')
  }

  return (
    <div className="flex h-full w-64 flex-col bg-sidebar">
      <div className={cn('flex shrink-0 items-center gap-3 px-6 pt-5 pb-4', headerClassName)}>
        <BrandLink href="/organizer" label="Organizer dashboard" wordmark={false} size="lg" />
        <div className="min-w-0">
          <p className="text-[17px] leading-tight font-semibold text-sidebar-foreground">Pelikat</p>
          {orgName === null ? (
            <Skeleton className="mt-1 h-4 w-28" aria-label="Loading organization name" />
          ) : (
            <p className="truncate text-[13px] text-muted-foreground" title={orgName}>{orgName}</p>
          )}
        </div>
      </div>

      <nav className="flex flex-1 flex-col gap-1 overflow-y-auto px-3 py-1" aria-label="Organizer">
        {navItems.map((item) => (
          <NavItem key={item.href} item={item} pathname={pathname} />
        ))}
      </nav>

      <div className="flex shrink-0 items-center justify-between gap-2 px-3 py-3">
        <div className="flex min-w-0 items-center gap-3 pl-3">
          <div
            aria-hidden="true"
            className="flex size-8 shrink-0 items-center justify-center rounded-full bg-sidebar-accent text-[14px] font-semibold text-sidebar-accent-foreground"
          >
            {userName.charAt(0).toUpperCase()}
          </div>
          <span className="truncate text-[14px] text-sidebar-foreground">{userName}</span>
        </div>
        <Button variant="ghost" size="icon" onClick={handleLogout} title="Sign out" aria-label="Sign out">
          <LogOut className="size-5" strokeWidth={1.75} />
        </Button>
      </div>
    </div>
  )
}

export function OrganizerSidebar() {
  const pathname = usePathname()
  return <SidebarContent pathname={pathname} />
}

export function OrganizerMobileNav() {
  const pathname = usePathname()
  const [open, setOpen] = useState(false)

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button variant="ghost" size="icon" className="lg:hidden" aria-label="Open menu">
          <Menu className="size-5" strokeWidth={1.75} />
        </Button>
      </SheetTrigger>
      <SheetContent
        side="left"
        className="w-64 gap-0 rounded-r-3xl border-r-0 bg-sidebar p-0 overflow-hidden"
        aria-describedby={undefined}
        // Close the sheet when any link inside it is followed (nav items, the
        // logo): the layout persists across navigations, so it would stay open.
        onClickCapture={(e) => {
          if ((e.target as HTMLElement).closest('a[href]')) setOpen(false)
        }}
      >
        <SheetTitle className="sr-only">Menu</SheetTitle>
        {/* Room for the sheet's close button. */}
        <SidebarContent pathname={pathname} headerClassName="pr-14" />
      </SheetContent>
    </Sheet>
  )
}

