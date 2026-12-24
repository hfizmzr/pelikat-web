import Link from "next/link"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { DashboardDemo } from "./dashboard-demo"
import { buttonShape, Container } from "./parts"
import { Skyline } from "./skyline"
import styles from "./landing.module.css"

const FACTS = [
  { title: "RM 0 upfront", text: "A commission applies only when a runner pays." },
  { title: "DuitNow QR, FPX, card", text: "Paid through HitPay, confirmed on its own." },
  { title: "Nothing to install", text: "Runners and volunteers use their browser." },
  { title: "Built for PDPA", text: "Consent recorded, IC files encrypted." },
]

export function HeroSection() {
  return (
    <Container>
      <section
        aria-labelledby="hero-title"
        className="grid gap-x-16 gap-y-[18px] pt-[clamp(40px,5.4vw,76px)] pb-[clamp(32px,3.4vw,48px)] lg:grid-cols-[1.35fr_1fr] lg:items-end"
      >
        <h1
          id="hero-title"
          className="text-[clamp(42px,5.3vw,72px)] leading-[1.02] font-semibold tracking-[-0.045em] text-balance"
        >
          Run your whole race from one place
        </h1>
        <div>
          <p className="text-[17px] text-pretty text-muted-foreground sm:text-lg">
            Pelikat handles entries, payments, kit collection, race photos and payouts for running event organizers in Malaysia.
          </p>
          <div className="mt-5 flex flex-wrap items-center gap-x-2 gap-y-1">
            <Button asChild className={cn(buttonShape, "max-sm:flex-1 max-sm:px-2.5")}>
              <Link href="/organizer/apply" data-hero-cta>Apply as organizer</Link>
            </Button>
            <Button asChild variant="outline" className={cn(buttonShape, "max-sm:flex-1 max-sm:px-2.5")}>
              <a href="#product">See how it works</a>
            </Button>
            <Button asChild variant="link" className="h-11 px-2.5 text-[15px] max-sm:w-full">
              <Link href="/register">I&apos;m a runner</Link>
            </Button>
          </div>
        </div>
      </section>

      {/* The sun comes up and the dashboard rises as the page scrolls */}
      <div className={styles.stage}>
        <span className={styles.dawn} />
        <span className={styles.sun} />
        <Skyline className={styles.skyline} />
        <span className={styles.ground} />
        <DashboardDemo className={styles.rise} />
      </div>

      <dl className="mt-[clamp(28px,3.4vw,44px)] grid grid-cols-2 gap-y-6 lg:grid-cols-4">
        {FACTS.map((f) => (
          <div key={f.title} className="pr-4 lg:border-l lg:border-border lg:px-7 lg:first:border-l-0 lg:first:pl-0">
            <dt className="text-[17px] font-semibold tracking-[-0.015em]">{f.title}</dt>
            <dd className="text-[15px] text-pretty text-muted-foreground">{f.text}</dd>
          </div>
        ))}
      </dl>
    </Container>
  )
}
