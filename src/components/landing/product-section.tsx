import type { ReactNode } from "react"
import { BadgeCheck } from "lucide-react"
import { cn } from "@/lib/utils"
import { StreamBars } from "./dashboard-demo"
import { GROSS, rm, RUNNERS } from "./demo-data"
import { EntryDemo, KitDemo, PaymentDemo, PhotoDemo, Sheet } from "./feature-demos"
import { FeatureIndex } from "./feature-index"
import { Container, SectionTitle, sectionSpace } from "./parts"
import { QrCode } from "./qr-code"
import styles from "./landing.module.css"

const INDEX = [
  { id: "entries", label: "Take entries" },
  { id: "payments", label: "Get paid" },
  { id: "kits", label: "Hand out kits" },
  { id: "photos", label: "Share photos" },
  { id: "wrap-up", label: "Close the race" },
]

function Feature({ id, title, more, bare, children }: { id: string; title: string; more: string; bare?: boolean; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="scroll-mt-[100px] not-first:mt-[clamp(72px,8vw,116px)]">
      <h3 id={`${id}-title`} className="max-w-[32ch] text-[clamp(22px,2.1vw,28px)] leading-tight font-semibold tracking-[-0.028em] text-pretty">
        {title} <span className={styles.quiet}>{more}</span>
      </h3>
      <div
        className={cn(
          "mt-7 overflow-clip rounded-[18px]",
          !bare && cn(styles.wash, styles.panel, "grid grid-cols-1 items-center gap-[clamp(16px,2.6vw,36px)] p-[clamp(18px,3.6vw,48px)] sm:min-h-[470px] sm:grid-cols-2"),
        )}
      >
        {children}
      </div>
    </section>
  )
}

export function ProductSection() {
  return (
    <section id="product" className={sectionSpace} aria-labelledby="product-title">
      <Container>
        <SectionTitle id="product-title" className="max-w-[23ch]" more="Each part already knows what the others did.">
          One system from the first entry to the payout.
        </SectionTitle>

        <div className="mt-[clamp(40px,5vw,72px)] grid gap-[clamp(32px,5vw,72px)] lg:grid-cols-[212px_minmax(0,1fr)]">
          <FeatureIndex items={INDEX} />
          <div className="min-w-0">
            <Feature
              id="entries"
              title="Open entries with one link."
              more="Set the categories, prices and places. Your event page and registration form are ready to share."
            >
              <EntryDemo />
            </Feature>

            <Feature
              id="payments"
              title="Every payment confirms its own entry."
              more="Nobody on your team opens a banking app to match screenshots."
            >
              <PaymentDemo code={<QrCode value="PELIKAT-SAMPLE-ENTRY-21K-0642" label="Sample payment QR code" />} />
            </Feature>

            <Feature
              id="kits"
              title="One kit for each runner, at any counter."
              more="Volunteers scan with their own phones, and a second scan of the same bib is stopped. Try it."
            >
              <KitDemo code={<QrCode value="PELIKAT-REPC:21K-0457" label="Sample runner QR key" />} />
            </Feature>

            <Feature
              id="photos"
              bare
              title="Photos find their runners."
              more="Upload the photographers' sets and Pelikat reads the bibs. Anything unclear waits for your review."
            >
              <PhotoDemo />
            </Feature>

            <Feature
              id="wrap-up"
              title="Finish with the paperwork done."
              more="Your income is already added up, and finishers of your virtual runs download their own certificates."
            >
              <div className={cn(styles.certificate, "px-7 py-[30px] text-sm")}>
                <p className="text-[13px] text-muted-foreground">This certifies that</p>
                <p className="mt-1.5 mb-2.5 text-[27px] leading-[1.08] font-semibold tracking-[-0.035em]">{RUNNERS[0].name}</p>
                <p>completed 21 km in the Pelikat Virtual Run 2027</p>
                <BadgeCheck className="mt-7 size-14 fill-hero stroke-card stroke-[1.5]" aria-hidden="true" />
              </div>
              <Sheet>
                <p className="text-base font-semibold tracking-[-0.015em]">Revenue by stream</p>
                <p className="flex items-baseline gap-1.5">
                  <span className="text-[32px] leading-tight font-semibold tracking-[-0.035em] tabular-nums">{rm(GROSS)}</span>
                  <span className="text-muted-foreground">gross</span>
                </p>
                <StreamBars />
              </Sheet>
            </Feature>
          </div>
        </div>
      </Container>
    </section>
  )
}
