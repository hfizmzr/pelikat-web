'use client'

import type { LucideIcon } from "lucide-react"
import { Building2, ChartLine, LayoutGrid, Lock, LogOut, Menu, ShieldCheck, ToggleRight, UserCog, Users, Wallet } from "lucide-react"
import { usePathname } from 'next/navigation'
import Link from 'next/link'
import { cn } from '@/lib/utils'
import { BrandLink } from '@/components/brand-mark'
import { Button } from '@/components/ui/button'
import {
  Sheet,
  SheetContent,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/sheet'
import { clearSavedPages } from '@/lib/bib-cache'
import { createClient } from '@/lib/supabase/client'
import { useRouter } from 'next/navigation'
import { useEffect, useMemo, useState } from 'react'
import type { User } from '@supabase/supabase-js'

export const ORGANIZERS_CHANGED_EVENT = 'pelikat:organizers-changed'

export function notifyOrganizersChanged() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(ORGANIZERS_CHANGED_EVENT))
  }
}

/** Shared sidebar nav data: signed-in user + active organizer count + logout. */
function useAdminNavData() {
  const supabase = useMemo(() => createClient(), [])
  const router = useRouter()
  const [user, setUser] = useState<User | null>(null)
  const [activeOrgCount, setActiveOrgCount] = useState(0)

  useEffect(() => {
    let active = true
    let latestSeq = 0
    supabase.auth.getUser().then(({ data }) => {
      if (active) setUser(data.user)
    })
    const refreshActiveOrgCount = () => {
      const seq = ++latestSeq
      supabase
        .from('organizers')
        .select('id', { count: 'exact', head: true })
        .eq('is_active', true)
        .then(({ count }) => {
          if (active && seq === latestSeq) setActiveOrgCount(count ?? 0)
        })
    }
    refreshActiveOrgCount()
    window.addEventListener(ORGANIZERS_CHANGED_EVENT, refreshActiveOrgCount)
    return () => {
      active = false
      window.removeEventListener(ORGANIZERS_CHANGED_EVENT, refreshActiveOrgCount)
    }
  }, [supabase])

  const handleLogout = async () => {
    await supabase.auth.signOut()
    await clearSavedPages()
    router.push('/login?switchAccount=1')
  }

  return { user, activeOrgCount, handleLogout }
}

// ─── Nav structure matching new design ──────────────────────────────────────
interface NavItem {
  title: string
  href: string
  icon: LucideIcon
}

const platformNav: NavItem[] = [
  { title: 'Overview', href: '/admin', icon: LayoutGrid },
  { title: 'Organizers', href: '/admin/organizers', icon: Building2 },
  { title: 'Registrations', href: '/admin/registrations', icon: Users },
  { title: 'System health', href: '/admin/nodes', icon: ChartLine },
]

const governanceNav: NavItem[] = [
  { title: 'Audit log', href: '/admin/audit-logs', icon: ShieldCheck },
  { title: 'Billing', href: '/admin/billing', icon: Wallet },
  { title: 'Settings', href: '/admin/settings', icon: ToggleRight },
  { title: 'Admin users', href: '/admin/users', icon: UserCog },
  { title: 'Security', href: '/admin/security', icon: Lock },
]

// ─── Sidebar content (shared between desktop & mobile Sheet) ─────────────────
function SidebarContent({
  pathname,
  user,
  onLogout,
  activeOrgCount,
  headerClassName,
}: {
  pathname: string
  user: User | null
  onLogout: () => void
  activeOrgCount: number
  headerClassName?: string
}) {
  const isActive = (href: string) =>
    href === '/admin' ? pathname === '/admin' : pathname.startsWith(href)

  return (
    <div className="flex h-full w-64 flex-col bg-sidebar">
      <div className={cn('flex shrink-0 items-center gap-3 px-6 pt-5 pb-4', headerClassName)}>
        <BrandLink href="/admin" label="Admin dashboard" wordmark={false} size="lg" />
        <div className="min-w-0">
          <p className="text-[17px] leading-tight font-semibold text-sidebar-foreground">Pelikat</p>
          <p className="text-[13px] text-muted-foreground">Admin</p>
        </div>
      </div>

      <nav className="flex flex-1 flex-col gap-4 overflow-y-auto px-3 py-1" aria-label="Admin">
        {[
          { label: 'Platform', items: platformNav },
          { label: 'Governance', items: governanceNav },
        ].map((section) => (
          <div key={section.label} className="flex flex-col gap-1">
            <p className="px-4 pb-1 text-[13px] text-muted-foreground">{section.label}</p>
            {section.items.map((item) => {
              const active = isActive(item.href)
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? 'page' : undefined}
                  className={cn(
                    'flex min-h-11 shrink-0 items-center gap-3.5 rounded-full px-4 text-[15px] outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50 forced-colors:aria-[current=page]:outline-2',
                    active
                      ? 'bg-sidebar-accent font-semibold text-sidebar-accent-foreground'
                      : 'font-medium text-sidebar-foreground hover:bg-accent'
                  )}
                >
                  <item.icon className="size-5 shrink-0" strokeWidth={active ? 2.25 : 1.75} aria-hidden="true" />
                  <span className="flex-1 truncate">{item.title}</span>
                  {item.href === '/admin/organizers' && activeOrgCount > 0 && (
                    <span className="text-[13px] font-medium tabular-nums">{activeOrgCount}</span>
                  )}
                </Link>
              )
            })}
          </div>
        ))}
      </nav>

      <div className="flex shrink-0 items-center justify-between gap-2 px-3 py-3">
        <div className="flex min-w-0 items-center gap-3 pl-3">
          <div
            aria-hidden="true"
            className="flex size-8 shrink-0 items-center justify-center rounded-full bg-sidebar-accent text-[14px] font-semibold text-sidebar-accent-foreground"
          >
            {user?.email?.[0]?.toUpperCase() ?? 'A'}
          </div>
          <span className="truncate text-[14px] text-sidebar-foreground">
            {user?.user_metadata?.full_name ?? user?.email?.split('@')[0] ?? 'Admin'}
          </span>
        </div>
        <Button variant="ghost" size="icon" onClick={onLogout} title="Sign out" aria-label="Sign out">
          <LogOut className="size-5" strokeWidth={1.75} />
        </Button>
      </div>
    </div>
  )
}

// ─── Desktop Sidebar ──────────────────────────────────────────────────────────
export function AdminSidebar() {
  const pathname = usePathname()
  const { user, activeOrgCount, handleLogout } = useAdminNavData()

  return (
    <div className="flex h-full w-64 flex-col">
      <SidebarContent pathname={pathname} user={user} onLogout={handleLogout} activeOrgCount={activeOrgCount} />
    </div>
  )
}

// ─── Mobile Nav (Sheet) ───────────────────────────────────────────────────────
export function AdminMobileNav() {
  const pathname = usePathname()
  const { user, activeOrgCount, handleLogout } = useAdminNavData()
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
        className="w-64 gap-0 overflow-hidden rounded-r-3xl border-r-0 bg-sidebar p-0"
        aria-describedby={undefined}
        // Close the sheet when any link inside it is followed (nav items, the
        // logo): the layout persists across navigations, so it would stay open.
        onClickCapture={(e) => {
          if ((e.target as HTMLElement).closest('a[href]')) setOpen(false)
        }}
      >
        <SheetTitle className="sr-only">Menu</SheetTitle>
        <SidebarContent
          pathname={pathname}
          user={user}
          onLogout={handleLogout}
          activeOrgCount={activeOrgCount}
          // Room for the sheet's close button.
          headerClassName="pr-14"
        />
      </SheetContent>
    </Sheet>
  )
}
