import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { CTASection } from "@/components/landing/cta-section"
import { ExtrasSection } from "@/components/landing/extras-section"
import { FaqSection } from "@/components/landing/faq-section"
import { Footer } from "@/components/landing/footer"
import { Header } from "@/components/landing/header"
import { HeroSection } from "@/components/landing/hero-section"
import { PricingSection } from "@/components/landing/pricing-section"
import { ProductSection } from "@/components/landing/product-section"
import { RaceMorning } from "@/components/landing/race-morning"
import styles from "@/components/landing/landing.module.css"
import { getUserRole } from "@/lib/auth/requireRole"
import { createClient } from "@/lib/supabase/server"

export const metadata: Metadata = {
  title: 'Pelikat',
  description: "Entries, payments, kit collection, race photos and payouts for running event organizers in Malaysia",
}

// Signed-in users (including the installed PWA, whose start_url is "/")
// go straight to their own home. The proxy still applies the active-account
// and profile gates on those routes.
const HOME_BY_ROLE = {
  admin: '/admin',
  organizer: '/organizer',
  expired: '/organizer/account-inactive',
  runner: '/runner',
} as const

export default async function Home() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (user) redirect(HOME_BY_ROLE[getUserRole(user)])

  return (
    <div className={styles.root}>
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[60] focus:rounded-lg focus:bg-primary focus:px-4 focus:py-2 focus:text-primary-foreground"
      >
        Skip to main content
      </a>
      <Header />
      <main id="main-content">
        <HeroSection />
        <ProductSection />
        <RaceMorning />
        <ExtrasSection />
        <PricingSection />
        <FaqSection />
        <CTASection />
      </main>
      <Footer />
    </div>
  )
}
