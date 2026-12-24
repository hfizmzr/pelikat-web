import Link from "next/link"
import { cn } from "@/lib/utils"
import { Logo } from "./nav"
import { Container } from "./parts"

const credits = [
  { title: "VIVAWEST Marathon 2022", by: "Thomas Krakow", license: "CC BY-SA 4.0", href: "https://commons.wikimedia.org/wiki/File:Runners_of_the_VIVAWEST_Marathon_2022_during_the_half_marathon.jpg" },
  { title: "Omagh Half Marathon, runners (2)", by: "Kenneth Allen", license: "CC BY-SA 2.0", href: "https://commons.wikimedia.org/wiki/File:Omagh_Half_Marathon_-_runners_(2)_-_geograph.org.uk_-_4403729.jpg" },
]

const columns = [
  {
    title: "Product",
    links: [
      { label: "Entries", href: "#entries" },
      { label: "Kit collection", href: "#kits" },
      { label: "Photos", href: "#photos" },
      { label: "Pricing", href: "#pricing" },
    ],
  },
  {
    title: "Account",
    links: [
      { label: "Log in", href: "/login" },
      { label: "Create runner account", href: "/register" },
      { label: "Apply as organizer", href: "/organizer/apply" },
    ],
  },
  { title: "Contact", links: [{ label: "admin@pelikat.com", href: "mailto:admin@pelikat.com" }] },
]

const linkClass =
  "rounded-sm outline-none transition-colors hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"

export function Footer() {
  return (
    <footer className="pt-16 pb-[calc(40px+env(safe-area-inset-bottom))]">
      <Container>
        <div className="grid grid-cols-2 gap-x-6 gap-y-8 md:grid-cols-[1.7fr_repeat(3,1fr)]">
          <div className="max-md:col-span-2">
            <Logo />
            <p className="mt-1 max-w-[30ch] text-[15px] text-muted-foreground">Race management for running events in Malaysia.</p>
          </div>
          {columns.map((col) => (
            <nav key={col.title} aria-label={col.title}>
              <p className="flex min-h-11 items-center text-[15px] font-semibold">{col.title}</p>
              <ul className="text-[15px] text-muted-foreground">
                {col.links.map((l) => (
                  <li key={l.href}>
                    <Link href={l.href} className={cn(linkClass, "inline-flex min-h-11 items-center lg:min-h-9")}>
                      {l.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
          ))}
        </div>

        <div className="mt-10 flex flex-col gap-3 border-t border-border pt-5 text-[13px] leading-relaxed text-muted-foreground lg:flex-row lg:justify-between lg:gap-12">
          <p className="shrink-0">&copy; {new Date().getFullYear()} Pelikat. All rights reserved.</p>
          <p className="max-w-[90ch] text-pretty lg:text-right">
            The race, runners and amounts shown are samples. Photos from Wikimedia Commons:{" "}
            {credits.map((c, i) => (
              <span key={c.href}>
                <a href={c.href} className={cn(linkClass, "underline underline-offset-2")} rel="noopener noreferrer" target="_blank">
                  {c.title}
                </a>{" "}
                by {c.by}, {c.license}
                {i < credits.length - 1 ? "; " : "."}
              </span>
            ))}
          </p>
        </div>
      </Container>
    </footer>
  )
}
