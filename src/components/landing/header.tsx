"use client"

import Link from "next/link"
import { useEffect, useState } from "react"
import { Menu } from "lucide-react"
import { ThemeToggle } from "@/components/theme-toggle"
import { Sheet, SheetClose, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { Logo, navLinks } from "./nav"
import { Container } from "./parts"
import styles from "./landing.module.css"

const focusRing = "outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"

export function Header() {
  const [scrolled, setScrolled] = useState(false)

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8)
    onScroll()
    window.addEventListener("scroll", onScroll, { passive: true })
    return () => window.removeEventListener("scroll", onScroll)
  }, [])

  return (
    <header
      className={cn(
        styles.page,
        "sticky top-0 z-40 border-b pt-[env(safe-area-inset-top)] transition-colors duration-200",
        scrolled ? "border-border" : "border-transparent",
      )}
    >
      <Container className="flex h-[68px] items-center justify-between">
        <div className="flex items-center gap-5">
          <Logo />
          <nav className="hidden items-center lg:flex" aria-label="Main navigation">
            {navLinks.map((link) => (
              <a
                key={link.href}
                href={link.href}
                className={cn(
                  "inline-flex min-h-11 items-center rounded-lg px-3 text-[15px] font-medium text-muted-foreground transition-colors hover:text-primary",
                  focusRing,
                )}
              >
                {link.label}
              </a>
            ))}
          </nav>
        </div>

        <div className="flex items-center">
          <ThemeToggle className={cn("hidden size-11 lg:flex", focusRing)} />
          <Link
            href="/login"
            className={cn("inline-flex min-h-11 items-center rounded-lg px-2.5 text-[15px] font-medium hover:text-primary sm:px-3", focusRing)}
          >
            Log in
          </Link>
          <Button asChild className="ml-1 rounded-[12px] px-3.5 sm:px-4 text-[15px] font-semibold">
            <Link href="/organizer/apply" aria-label="Apply as organizer">Apply</Link>
          </Button>

          <Sheet>
            <SheetTrigger asChild>
              <button
                type="button"
                className={cn(
                  "-mr-2.5 ml-1 inline-flex h-11 w-11 touch-manipulation items-center justify-center rounded-full transition-colors hover:bg-accent lg:hidden",
                  focusRing,
                )}
                aria-label="Open menu"
              >
                <Menu className="size-5" />
              </button>
            </SheetTrigger>
            <SheetContent side="right" className="w-[300px] rounded-l-3xl border-l-0 pb-[env(safe-area-inset-bottom)]">
              <SheetTitle className="sr-only">Navigation menu</SheetTitle>
              {/* SheetClose so tapping a link dismisses the menu; otherwise a
                  hash link only scrolls the page behind the open sheet. */}
              <nav className="flex flex-col gap-1 px-3 pt-16" aria-label="Mobile navigation">
                {[...navLinks, { label: "Create runner account", href: "/register" }].map((link) => (
                  <SheetClose asChild key={link.href}>
                    <Link
                      href={link.href}
                      className={cn(
                        "flex min-h-12 items-center rounded-full px-4 text-[16px] font-medium transition-colors hover:bg-accent",
                        focusRing,
                      )}
                    >
                      {link.label}
                    </Link>
                  </SheetClose>
                ))}
              </nav>
              <div className="mx-3 mt-2 flex items-center justify-between border-t border-border pt-3 pl-4 text-[16px] font-medium">
                Theme
                <ThemeToggle className={cn("size-11", focusRing)} />
              </div>
            </SheetContent>
          </Sheet>
        </div>
      </Container>
    </header>
  )
}
