import Link from "next/link"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { buttonShape, Container, SectionTitle, sectionSpace } from "./parts"
import styles from "./landing.module.css"

const TERMS = [
  { label: "Annual or setup fee", value: "None" },
  { label: "Each completed transaction", value: "Commission" },
  { label: "Runner accounts", value: "Free" },
  { label: "Payout", value: "To your bank account, after the event closes" },
]

export function PricingSection() {
  return (
    <section id="pricing" className={cn(sectionSpace, styles.wash)} aria-labelledby="pricing-title">
      <Container className="grid items-start gap-x-[clamp(40px,7vw,110px)] gap-y-10 lg:grid-cols-[1fr_1.1fr]">
        <div>
          <SectionTitle id="pricing-title" more="You pay when your runners do, and never before.">
            Free to start.
          </SectionTitle>
          <Button asChild className={cn(buttonShape, "mt-6")}>
            <Link href="/organizer/apply">Apply as organizer</Link>
          </Button>
        </div>
        <dl className="text-[17px]">
          <div className="flex items-baseline justify-between gap-6 pb-[18px]">
            <dt className="text-muted-foreground">Upfront</dt>
            <dd className="text-[clamp(48px,6vw,84px)] leading-[0.9] font-semibold tracking-[-0.055em] whitespace-nowrap">RM 0</dd>
          </div>
          {TERMS.map((t) => (
            <div key={t.label} className="flex items-baseline justify-between gap-6 border-t border-border py-[18px]">
              <dt className="text-muted-foreground">{t.label}</dt>
              <dd className="text-right font-semibold">{t.value}</dd>
            </div>
          ))}
        </dl>
      </Container>
    </section>
  )
}
