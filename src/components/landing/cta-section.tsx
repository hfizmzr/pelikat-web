import Link from "next/link"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { buttonShape, Container } from "./parts"
import { Skyline } from "./skyline"
import styles from "./landing.module.css"

export function CTASection() {
  return (
    <Container>
      <section
        aria-labelledby="cta-title"
        className={cn(styles.closing, "px-[clamp(22px,5vw,72px)] pt-[clamp(48px,6vw,88px)] pb-[clamp(190px,21vw,290px)]")}
      >
        <h2 id="cta-title" className="max-w-[15ch] text-[clamp(34px,4.6vw,62px)] leading-[1.04] font-semibold tracking-[-0.045em] text-balance">
          Put your next race on Pelikat
        </h2>
        <div className="mt-5 flex flex-wrap gap-2.5">
          <Button asChild className={buttonShape}>
            <Link href="/organizer/apply">Apply as organizer</Link>
          </Button>
          <Button asChild variant="outline" className={cn(buttonShape, "bg-card hover:bg-accent")}>
            <Link href="/register">Create runner account</Link>
          </Button>
        </div>
        <Skyline sunrise className={styles.closingSkyline} />
      </section>
    </Container>
  )
}
