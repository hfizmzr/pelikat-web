import type { Metadata } from 'next'
import Link from 'next/link'
import { ArrowLeft, ShieldCheck } from 'lucide-react'

export const metadata: Metadata = {
  title: 'Privacy Policy — Pelikat',
  description: 'How Pelikat collects, protects, retains, and erases personal data under Malaysia PDPA 2010 (Act 709).',
}

export default function PrivacyPolicyPage() {
  return (
    <main className="min-h-screen bg-background text-foreground">
      <header className="sticky top-0 z-40 bg-background/90 backdrop-blur-xl border-b border-border">
        <div className="max-w-3xl mx-auto flex items-center gap-3 h-14 px-5">
          <Link
            href="/"
            className="w-9 h-9 flex items-center justify-center rounded-full text-muted-foreground hover:bg-card transition-colors -ml-2"
            aria-label="Back to home"
          >
            <ArrowLeft className="size-5" />
          </Link>
          <span className="text-sm font-medium text-muted-foreground">Pelikat</span>
        </div>
      </header>

      <article className="max-w-3xl mx-auto px-5 py-10 space-y-8">
        <div className="space-y-2">
          <div className="inline-flex items-center gap-2 text-xs font-medium text-primary bg-primary/10 border border-primary/20 px-3 py-1 rounded-full">
            <ShieldCheck className="size-3.5" />
            Malaysia PDPA 2010 (Act 709)
          </div>
          <h1 className="text-3xl font-medium tracking-tight">Privacy Policy</h1>
          <p className="text-sm text-muted-foreground">
            Effective date: December 2026
          </p>
        </div>

        <section className="rounded-2xl border border-border bg-card p-6 space-y-3">
          <h2 className="text-lg font-medium">1. Personal data we collect</h2>
          <p className="text-sm text-muted-foreground leading-relaxed">
            When you create a Pelikat account, register for an event, order merchandise, or apply as an organizer,
            we may collect:
          </p>
          <ul className="list-disc pl-5 space-y-1.5 text-sm text-muted-foreground leading-relaxed">
            <li>Runner profile details: full name, email address, phone number, date of birth, gender, t-shirt size, and emergency contact details.</li>
            <li>Identity verification data: IC or passport number and optional uploaded identification document for race verification and age-category eligibility.</li>
            <li>Event and race data: BIB numbers, run logs, optional foreground GPS route coordinates, race kit collection logs, and bib-matched race photographs.</li>
            <li>Organizer onboarding data: organization contact details, terms acceptance timestamp, and payout bank account details.</li>
          </ul>
        </section>

        <section className="rounded-2xl border border-border bg-card p-6 space-y-3">
          <h2 className="text-lg font-medium">2. Security &amp; encryption at rest</h2>
          <p className="text-sm text-muted-foreground leading-relaxed">
            Sensitive identifiers — including runner IC/passport numbers, organizer payout bank account numbers, and
            representative identity card proofs — are encrypted with AES-256-GCM before database storage and are
            redacted from platform audit log snapshots.
          </p>
          <p className="text-sm text-muted-foreground leading-relaxed">
            Access is restricted by role-based controls, row-level security policies, HTTPS/TLS in transit, and
            revocable time-limited links for temporary REPC check-in staff.
          </p>
        </section>

        <section className="rounded-2xl border border-border bg-card p-6 space-y-3">
          <h2 className="text-lg font-medium">3. Retention &amp; automatic deletion</h2>
          <ul className="list-disc pl-5 space-y-1.5 text-sm text-muted-foreground leading-relaxed">
            <li>Representative photo and encrypted IC proofs captured during forwarded-QR proxy kit collection (without a consent code) are blocked from access once 30 days have passed after the event date and scheduled for automatic purge in batched cleanup runs.</li>
            <li>Confirmed payment commission snapshots and organizer payout records remain immutable for financial auditability.</li>
            <li>Uploaded identification documents are restricted to private storage and purged under our retention schedule once no longer required.</li>
          </ul>
        </section>

        <section className="rounded-2xl border border-border bg-card p-6 space-y-3">
          <h2 className="text-lg font-medium">4. Your rights &amp; account erasure</h2>
          <p className="text-sm text-muted-foreground leading-relaxed">
            <strong>Runners:</strong> Runners with a saved profile may erase their account at any time via{' '}
            <Link href="/runner/profile" className="underline text-foreground hover:text-primary">
              Profile → Danger zone → Delete my account
            </Link>
            . Runners who have not yet saved a profile may request account deletion via{' '}
            <a
              href="mailto:admin@pelikat.com?subject=Runner%20PDPA%20Account%20Deletion%20Request"
              className="underline text-foreground hover:text-primary"
            >
              admin@pelikat.com
            </a>
            . Self-service account erasure is available to runner accounts only and anonymizes profile fields, removes
            contact and emergency details, wipes encrypted IC data, and scrubs sensitive fields from runner profile
            audit log entries. Historical race-kit collection logs (<code>repc_collections</code>, which may retain
            the runner name recorded at check-in) and confirmed financial records remain retained for event operations
            and auditability.
          </p>
          <p className="text-sm text-muted-foreground leading-relaxed">
            <strong>Organizers:</strong> To request erasure of your organizer onboarding data, contact Pelikat platform
            support at{' '}
            <a
              href="mailto:admin@pelikat.com?subject=Organizer%20PDPA%20Data%20Erasure%20Request"
              className="underline text-foreground hover:text-primary"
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
