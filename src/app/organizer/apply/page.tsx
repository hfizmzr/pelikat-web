"use client"

import { useState } from "react"
import { HeroCard } from "@/components/app/hero-card"
import { Button } from "@/components/ui/button"
import { BadgeCheck, BarChart3, Camera, Check, CreditCard, QrCode, Route } from "lucide-react"
import ApplyForm from "@/components/organizer/apply-form"

const features = [
  { icon: CreditCard, title: "Registration and payments", description: "Categories and prices per event. Runners pay by DuitNow QR, FPX or card through HitPay." },
  { icon: QrCode, title: "QR kit collection", description: "Every entry gets a QR key. Scan it at the counter from any phone; duplicates are flagged." },
  { icon: Camera, title: "Race photos by bib", description: "Upload the photographers' sets and photos are matched to runners by bib number." },
  { icon: BadgeCheck, title: "Badges and e-certificates", description: "Finishers earn badges, and each badge issues a certificate with their name and bib." },
  { icon: Route, title: "Virtual runs", description: "Set a target distance. Runners log runs by GPS on their phone and the badge follows." },
  { icon: BarChart3, title: "Analytics and merch", description: "Registrations, revenue and demographics per event, plus a merch store fulfilled by you." },
]

export default function OrganizerApplyPage() {
  const [showForm, setShowForm] = useState(false)

  if (showForm) {
    return <ApplyForm />
  }

  return (
    <div className="min-h-[calc(100dvh-3.5rem)]">
      <section className="mx-auto grid w-full max-w-6xl gap-8 px-4 py-10 sm:px-6 lg:grid-cols-[1.4fr_1fr] lg:items-start lg:gap-12 lg:py-20">
        <div>
          <h1 className="max-w-[18ch] text-[36px] leading-[1.08] font-semibold tracking-tight text-balance sm:text-[48px]">
            Run your races on Pelikat
          </h1>
          <p className="mt-5 max-w-[52ch] text-[17px] leading-relaxed text-muted-foreground">
            Apply with your organizer details, payout bank account, and first event. Once approved,
            publish your event and entries open with zero upfront fee.
          </p>

          <ul className="mt-8 grid gap-3 sm:grid-cols-2 lg:mt-10">
            {features.map((feature) => {
              const Icon = feature.icon
              return (
                <li key={feature.title} className="rounded-3xl bg-card p-5">
                  <span
                    aria-hidden="true"
                    className="flex size-11 items-center justify-center rounded-[14px] bg-secondary text-secondary-foreground"
                  >
                    <Icon className="size-5" />
                  </span>
                  <h2 className="mt-4 text-base font-semibold">{feature.title}</h2>
                  <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{feature.description}</p>
                </li>
              )
            })}
          </ul>
        </div>

        <HeroCard className="sm:p-8 lg:sticky lg:top-8" aria-labelledby="access-title">
          <h2 id="access-title" className="text-lg font-semibold">Organizer access</h2>
          <p className="mt-0.5 text-[15px]">Every feature included — no annual fee</p>
          <p className="mt-6 text-[36px] leading-none font-semibold tracking-tight tabular-nums">RM 0 upfront</p>
          <p className="mt-2 text-[15px] font-medium">
            Commission deducted per transaction
          </p>
          <ul className="mt-6 flex flex-col gap-3">
            {[
              "Unlimited events with zero subscription cost",
              "Centralized HitPay collection (DuitNow QR, FPX, card)",
              "Net payouts settled after registration or merch close",
              "Payments, kit collection, photos, badges & merch",
            ].map((item) => (
              <li key={item} className="flex items-start gap-2.5 text-[15px]">
                <Check aria-hidden="true" className="mt-1 size-4 shrink-0" strokeWidth={2.5} />
                {item}
              </li>
            ))}
          </ul>
          <Button size="lg" className="mt-8 w-full bg-hero-foreground text-hero hover:bg-hero-foreground/90 focus-visible:ring-hero-foreground/60" onClick={() => setShowForm(true)}>
            Apply as organizer
          </Button>
          <p className="mt-4 text-[13px]">
            Runner accounts are free. Platform commission is deducted from your listed price per completed order.
          </p>
        </HeroCard>
      </section>
    </div>
  )
}
