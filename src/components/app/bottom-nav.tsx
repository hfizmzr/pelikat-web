"use client"

import type { LucideIcon } from "lucide-react"
import Link from "next/link"
import { usePathname } from "next/navigation"

export type BottomNavItem = { href: string; icon: LucideIcon; label: string }

/** The docked menu of the phone layouts. The first item is the home tab. */
export function BottomNav({ items }: { items: readonly BottomNavItem[] }) {
  const pathname = usePathname()
  return (
    <nav aria-label="Main" className="absolute inset-x-0 bottom-0 z-50 bg-card pb-[env(safe-area-inset-bottom)]">
      <div className="flex px-2 pt-2.5 pb-2">
        {items.map(({ href, icon: Icon, label }) => {
          // Home is a prefix of every other tab, so it only matches exactly.
          const active = pathname === href || (href !== items[0].href && pathname.startsWith(href))
          return (
            <Link
              key={href}
              href={href}
              aria-current={active ? "page" : undefined}
              className="group flex min-h-[52px] flex-1 flex-col items-center gap-1 text-[13px] leading-4 font-medium text-muted-foreground outline-none transition-colors hover:text-foreground aria-[current=page]:font-bold aria-[current=page]:text-foreground"
            >
              <span className="flex h-8 w-full max-w-[60px] items-center justify-center rounded-full transition-colors group-hover:bg-muted group-focus-visible:ring-[3px] group-focus-visible:ring-ring/50 group-aria-[current=page]:bg-secondary group-aria-[current=page]:text-secondary-foreground">
                <Icon aria-hidden="true" className="size-[21px]" strokeWidth={active ? 2.4 : 1.8} />
              </span>
              {label}
            </Link>
          )
        })}
      </div>
    </nav>
  )
}
