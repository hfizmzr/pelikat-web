"use client"

import Link from "next/link"
import { useEffect, useState } from "react"
import { Menu } from "lucide-react"
import { ThemeToggle } from "@/components/theme-toggle"
import { Sheet, SheetClose, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet"
import { cn } from "@/lib/utils"
import { Logo, navLinks } from "./nav"
import styles from "./landing.module.css"

function ThemeSwitch() {
  return (
    <ThemeToggle className="rounded-[10px] text-[var(--muted)] hover:bg-[var(--surface-3)] hover:text-[var(--ink)] [&_svg]:size-[18px]" />
  )
}

export function Header() {
  const [scrolled, setScrolled] = useState(false)

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8)
    onScroll()
    window.addEventListener("scroll", onScroll, { passive: true })
    return () => window.removeEventListener("scroll", onScroll)
  }, [])

  return (
    <header className={cn(styles.header, scrolled && styles.headerScrolled)}>
      <div className={cn(styles.container, "flex h-16 items-center justify-between gap-6")}>
        <Logo />

        <nav className="hidden items-center gap-8 lg:flex" aria-label="Main navigation">
          {navLinks.map((link) => (
            <a
              key={link.href}
              href={link.href}
              className={cn(styles.link, "py-2 text-[14px] text-[var(--ink-2)]")}
            >
              {link.label}
            </a>
          ))}
        </nav>

        <div className="hidden items-center gap-2 lg:flex">
          <ThemeSwitch />
          <Link href="/login" className={cn(styles.link, "px-3 py-2 text-[14px] text-[var(--ink-2)]")}>
            Log in
          </Link>
          <Link href="/organizer/apply" className={cn(styles.btn, styles.btnPrimary, styles.btnSm)}>
            Apply as organizer
          </Link>
        </div>

        <div className="flex items-center gap-1 lg:hidden">
          <ThemeSwitch />
          <Link href="/login" className={cn(styles.link, "inline-flex min-h-11 items-center px-3 text-[14px] text-[var(--ink-2)]")}>
            Log in
          </Link>
          <Sheet>
            <SheetTrigger asChild>
              <button
                type="button"
                className="inline-flex h-11 w-11 touch-manipulation items-center justify-center rounded-[10px] hover:bg-[var(--surface-3)]"
                aria-label="Open menu"
              >
                <Menu className="size-5" />
              </button>
            </SheetTrigger>
            <SheetContent side="right" className="w-[300px] bg-background pb-[env(safe-area-inset-bottom)]">
              <SheetTitle className="sr-only">Navigation menu</SheetTitle>
              {/* SheetClose so tapping a link dismisses the menu; otherwise a
                  hash link only scrolls the page behind the open sheet. */}
              <nav className="flex flex-col gap-4 px-6 pt-16" aria-label="Mobile navigation">
                {navLinks.map((link) => (
                  <SheetClose asChild key={link.href}>
                    <a href={link.href} className="rounded-lg py-3 text-[17px]">
                      {link.label}
                    </a>
                  </SheetClose>
                ))}
                <SheetClose asChild>
                  <Link href="/register" className="rounded-lg py-3 text-[17px]">
                    Create runner account
                  </Link>
                </SheetClose>
                <SheetClose asChild>
                  <Link
                    href="/organizer/apply"
                    className="mt-4 inline-flex min-h-12 items-center justify-center rounded-[10px] bg-primary px-5 font-medium text-primary-foreground"
                  >
                    Apply as organizer
                  </Link>
                </SheetClose>
              </nav>
            </SheetContent>
          </Sheet>
        </div>
      </div>
    </header>
  )
}
