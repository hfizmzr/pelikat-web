import type { Metadata } from 'next'
import Link from 'next/link'
import { ArrowLeft } from 'lucide-react'
import { PageHeader } from '@/components/app/page-header'
import { Button } from '@/components/ui/button'

export const metadata: Metadata = {
  title: 'Privacy Policy — Pelikat',
  description: 'How Pelikat collects, protects, retains, and erases personal data under Malaysia PDPA 2010 (Act 709).',
}

export default function PrivacyPolicyPage() {
  return (
    <main className="min-h-screen bg-background text-foreground">
      <header className="sticky top-0 z-40 bg-background/95 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-3xl items-center gap-1 px-5">
          <Button asChild variant="ghost" size="icon" className="-ml-3">
            <Link href="/" aria-label="Back to home">
              <ArrowLeft aria-hidden="true" className="size-5" />
            </Link>
          </Button>
          <span className="text-[17px] font-semibold">Pelikat</span>
        </div>
      </header>

      <article className="mx-auto flex max-w-3xl flex-col gap-4 px-5 pt-2 pb-10">
        <PageHeader title="Privacy Policy" description="Malaysia PDPA 2010 (Act 709) · Effective date: December 2026" className="mb-2" />

        <section className="flex flex-col gap-3 rounded-3xl bg-card p-5 text-card-foreground sm:p-6">
          <h2 className="text-lg leading-snug font-semibold">1. Personal data we collect</h2>
          <p className="text-[15px] leading-relaxed text-muted-foreground">
            When you create a Pelikat account, register for an event, order merchandise, or apply as an organizer,
            we may collect:
          </p>
          <ul className="list-disc pl-5 space-y-1.5 text-[15px] leading-relaxed text-muted-foreground">
            <li>Runner profile details: full name, email address, phone number, date of birth, gender, t-shirt size, and emergency contact details.</li>
            <li>Identity verification data: IC or passport number and optional uploaded identification document for race verification and age-category eligibility.</li>
            <li>Event and race data: BIB numbers, run logs, optional foreground GPS route coordinates, race kit collection logs, and bib-matched race photographs.</li>
            <li>Organizer onboarding data: organization contact details, terms acceptance timestamp, and payout bank account details.</li>
          </ul>
        </section>

        <section className="flex flex-col gap-3 rounded-3xl bg-card p-5 text-card-foreground sm:p-6">
          <h2 className="text-lg leading-snug font-semibold">2. Security &amp; encryption at rest</h2>
          <p className="text-[15px] leading-relaxed text-muted-foreground">
            Sensitive identifiers — including runner IC/passport numbers, organizer payout bank account numbers, and
            representative identity card proofs — are encrypted with AES-256-GCM before database storage and are
            redacted from platform audit log snapshots.
          </p>
          <p className="text-[15px] leading-relaxed text-muted-foreground">
            Access is restricted by role-based controls, row-level security policies, HTTPS/TLS in transit, and
            revocable time-limited links for temporary REPC check-in staff.
          </p>
        </section>

        <section className="flex flex-col gap-3 rounded-3xl bg-card p-5 text-card-foreground sm:p-6">
          <h2 className="text-lg leading-snug font-semibold">3. Retention &amp; automatic deletion</h2>
          <ul className="list-disc pl-5 space-y-1.5 text-[15px] leading-relaxed text-muted-foreground">
            <li>Representative photo and encrypted IC proofs captured during forwarded-QR proxy kit collection (without a consent code) are blocked from access once 30 days have passed after the event date and scheduled for automatic purge in batched cleanup runs.</li>
            <li>Confirmed payment commission snapshots and organizer payout records remain immutable for financial auditability.</li>
            <li>Uploaded identification documents are restricted to private storage and purged under our retention schedule once no longer required.</li>
          </ul>
        </section>

        <section className="flex flex-col gap-3 rounded-3xl bg-card p-5 text-card-foreground sm:p-6">
          <h2 className="text-lg leading-snug font-semibold">4. Your rights &amp; account erasure</h2>
          <p className="text-[15px] leading-relaxed text-muted-foreground">
            <strong>Runners:</strong> Runners with a saved profile may erase their account at any time via{' '}
            <Link href="/runner/profile" className="wrap-anywhere text-foreground underline underline-offset-4 hover:text-primary">
              Profile → Danger zone → Delete my account
            </Link>
            . Runners who have not yet saved a profile may request account deletion via{' '}
            <a
              href="mailto:admin@pelikat.com?subject=Runner%20PDPA%20Account%20Deletion%20Request"
              className="wrap-anywhere text-foreground underline underline-offset-4 hover:text-primary"
            >
              admin@pelikat.com
            </a>
            . Self-service account erasure is available to runner accounts only and anonymizes profile fields, removes
            contact and emergency details, wipes encrypted IC data, and scrubs sensitive fields from runner profile
            audit log entries. Historical race-kit collection logs (<code>repc_collections</code>, which may retain
            the runner name recorded at check-in) and confirmed financial records remain retained for event operations
            and auditability.
          </p>
          <p className="text-[15px] leading-relaxed text-muted-foreground">
            <strong>Organizers:</strong> To request erasure of your organizer onboarding data, contact Pelikat platform
            support at{' '}
            <a
              href="mailto:admin@pelikat.com?subject=Organizer%20PDPA%20Data%20Erasure%20Request"
              className="wrap-anywhere text-foreground underline underline-offset-4 hover:text-primary"
            >
              admin@pelikat.com
            </a>
            . Confirmed payment commission snapshots and payout records remain retained for financial auditability.
          </p>
        </section>
      </article>
    </main>
  )
}
