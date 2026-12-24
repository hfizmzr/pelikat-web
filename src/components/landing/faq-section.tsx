import { Plus } from "lucide-react"
import { cn } from "@/lib/utils"
import { Container, SectionTitle, sectionSpace } from "./parts"
import styles from "./landing.module.css"

const FAQS = [
  {
    q: "What do we need to get started?",
    a: "Your organizer details, a bank account for payouts and your first event. Once you're approved, you can publish it and open entries.",
  },
  {
    q: "How do runners pay?",
    a: "By DuitNow QR, FPX or card through HitPay. The entry is confirmed when the payment goes through.",
  },
  {
    q: "Do runners need to install an app?",
    a: "No. Pelikat runs in the browser. Runners can add it to their home screen, where it opens like an app.",
  },
  {
    q: "Do volunteers need special scanners?",
    a: "No. The scanner opens in the browser of an ordinary phone.",
  },
  {
    q: "How is runner data protected?",
    a: "IC and passport documents are encrypted, runners give PDPA consent before uploading anything, and organizers see masked details instead of the documents.",
  },
  {
    q: "Can we run a virtual event?",
    a: "Yes. Make the event virtual and set a target distance. Runners log their runs by GPS and earn the badge and certificate when they reach it.",
  },
]

export function FaqSection() {
  return (
    <section id="faq" className={sectionSpace} aria-labelledby="faq-title">
      <Container className="grid gap-x-[clamp(40px,7vw,110px)] gap-y-8 lg:grid-cols-[1fr_1.5fr]">
        <div>
          <SectionTitle id="faq-title" className="text-balance">Questions organizers ask</SectionTitle>
          <p className="mt-4 text-muted-foreground">
            Something else? Email{" "}
            <a href="mailto:admin@pelikat.com" className="font-medium text-primary underline underline-offset-4">
              admin@pelikat.com
            </a>
          </p>
        </div>
        <div>
          {FAQS.map((item, i) => (
            <details key={item.q} className={cn(styles.faqItem, "border-t border-border")} open={i === 0}>
              <summary className="flex min-h-[66px] cursor-pointer items-center justify-between gap-5 rounded-lg text-lg leading-snug font-semibold tracking-[-0.015em] outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50">
                {item.q}
                <Plus className={cn(styles.faqIcon, "size-5 shrink-0 text-muted-foreground")} aria-hidden="true" />
              </summary>
              <p className="max-w-[62ch] pr-10 pb-6 text-pretty text-muted-foreground">{item.a}</p>
            </details>
          ))}
        </div>
      </Container>
    </section>
  )
}
