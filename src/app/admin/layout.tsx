'use client'

import { Plus } from "lucide-react"
import { useEffect } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { getUserRole } from '@/lib/auth/requireRole'
import { AdminSidebar, AdminMobileNav } from '@/components/layout/admin-sidebar'
import { KeepOwnPages } from '@/components/pwa/keep-own-pages'
import { Toaster } from '@/components/ui/sonner'
import { ThemeToggle } from '@/components/theme-toggle'
import { BrandLink } from '@/components/brand-mark'
import { Button } from '@/components/ui/button'
import Link from 'next/link'

export default function AdminLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const router = useRouter()
  const pathname = usePathname()
  const supabase = createClient()

  // Auth guard
  useEffect(() => {
    async function checkRole() {
      const { data: { user } } = await supabase.auth.getUser()
      const role = getUserRole(user)
      if (role !== 'admin') {
        router.push('/')
      }
    }
    checkRole()
  }, [router, supabase])

  return (
    <div className="flex min-h-dvh bg-background">
      <div className="hidden shrink-0 lg:sticky lg:top-0 lg:flex lg:h-dvh lg:flex-col">
        <AdminSidebar />
      </div>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-40 flex h-16 shrink-0 items-center justify-between gap-4 bg-background/95 px-4 backdrop-blur-md sm:px-6">
          <div className="flex items-center gap-2 lg:hidden">
            <AdminMobileNav />
            {/* Sidebar (and its logo) is hidden below lg: keep the mark in the bar. */}
            <BrandLink href="/admin" label="Admin dashboard" wordmark={false} />
          </div>
          <div className="flex-1" />
          <div className="flex items-center gap-1">
            <ThemeToggle />
            {/* The organizers page has its own button, which opens the form. */}
            {pathname !== '/admin/organizers' && (
              <Button asChild>
                <Link href="/admin/organizers" aria-label="Add organizer">
                  <Plus aria-hidden="true" />
                  <span className="hidden sm:inline">Add organizer</span>
                </Link>
              </Button>
            )}
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1440px] flex-1 px-4 pt-2 pb-8 sm:px-6">{children}</main>
      </div>

      <KeepOwnPages />
      <Toaster richColors position="bottom-right" />
    </div>
  )
}
