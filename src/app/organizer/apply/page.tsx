"use client"

import { useState } from "react"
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
      <section className="mx-auto grid w-full max-w-6xl gap-12 px-4 py-16 sm:px-8 lg:grid-cols-[1.4fr_1fr] lg:items-start lg:py-24">
        <div>
          <h1 className="max-w-[18ch] text-[36px] leading-[1.08] font-medium tracking-[-0.02em] text-foreground sm:text-[48px]">
            Run your races on Pelikat
          </h1>
          <p className="mt-5 max-w-[52ch] text-[17px] leading-relaxed text-muted-foreground">
            Apply with your organizer details, payout bank account, and first event. Once approved,
            publish your event and entries open with zero upfront fee.
          </p>

          <ul className="mt-12 grid gap-x-10 gap-y-8 sm:grid-cols-2">
            {features.map((feature) => {
              const Icon = feature.icon
              return (
                <li key={feature.title}>
                  <h2 className="flex items-center gap-2.5 text-[15px] font-medium text-foreground">
                    <Icon className="size-[18px] text-muted-foreground" strokeWidth={1.75} />
                    {feature.title}
                  </h2>
                  <p className="mt-1.5 text-[14px] leading-relaxed text-muted-foreground">{feature.description}</p>
                </li>
              )
            })}
          </ul>
        </div>

        <div className="rounded-2xl border border-border bg-card p-6 sm:p-8 lg:sticky lg:top-8">
          <h2 className="text-[16px] font-medium text-foreground">Organizer access</h2>
          <p className="mt-1 text-[14px] text-muted-foreground">Every feature included — no annual fee</p>
          <p className="mt-6 flex items-baseline gap-2">
            <span className="text-[36px] leading-none font-medium tabular-nums text-foreground">RM 0 upfront</span>
          </p>
          <p className="mt-2 text-[14px] font-medium text-primary">
            Commission deducted per transaction
          </p>
          <ul className="mt-6 space-y-2.5">
            {[
              "Unlimited events with zero subscription cost",
              "Centralized HitPay collection (DuitNow QR, FPX, card)",
              "Net payouts settled after registration or merch close",
              "Payments, kit collection, photos, badges & merch",
            ].map((item) => (
              <li key={item} className="flex items-start gap-2.5 text-[14px] text-foreground">
                <Check className="mt-0.5 size-4 shrink-0 text-muted-foreground" strokeWidth={2} />
                {item}
              </li>
            ))}
          </ul>
          <Button size="lg" className="mt-8 w-full" onClick={() => setShowForm(true)}>
            Apply as organizer
          </Button>
          <p className="mt-4 text-[13px] text-muted-foreground">
            Runner accounts are free. Platform commission is deducted from your listed price per completed order.
          </p>
        </div>
      </section>
    </div>
  )
}
