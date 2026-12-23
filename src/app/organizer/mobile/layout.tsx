'use client'

import { ScanLine, Calendar, Gauge, House, ShoppingBag } from "lucide-react"
import { useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { getUserRole } from '@/lib/auth/requireRole'
import { BottomNav } from '@/components/app/bottom-nav'

const NAV_ITEMS = [
  { href: '/organizer/mobile', icon: House, label: 'Home' },
  { href: '/organizer/mobile/events', icon: Calendar, label: 'Events' },
  { href: '/organizer/mobile/scanner', icon: ScanLine, label: 'Scan' },
  { href: '/organizer/mobile/console', icon: Gauge, label: 'Console' },
  { href: '/organizer/mobile/merch', icon: ShoppingBag, label: 'Merch' },
] as const

export default function OrganizerMobileLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const router = useRouter()
  const supabase = createClient()

  useEffect(() => {
    async function checkRole() {
      const {
        data: { user },
      } = await supabase.auth.getUser()
      const role = getUserRole(user)

      if (role !== 'organizer') {
        router.push('/login')
      }
    }
    checkRole()
  }, [router, supabase])

  return (
    <div className="min-h-dvh bg-background flex justify-center overflow-hidden">
      <div className="flex flex-col w-full max-w-md h-[100dvh] bg-background overscroll-none select-none relative">
        {/* Main scrollable content area - padded for bottom nav */}
        <main className="flex-1 scroll-pb-24 overflow-x-hidden overflow-y-auto pb-24">{children}</main>
        <BottomNav items={NAV_ITEMS} />
      </div>
    </div>
  )
}
