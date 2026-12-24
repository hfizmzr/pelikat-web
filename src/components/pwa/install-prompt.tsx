import { Smartphone } from 'lucide-react'
import { SectionCard } from '@/components/app/section-card'

const GUIDES = [
  {
    system: 'iOS (Safari)',
    steps: [
      <>Tap the <strong className="text-foreground">Share</strong> button at the bottom of the screen.</>,
      <>Scroll down and tap <strong className="text-foreground">Add to home screen</strong>.</>,
    ],
  },
  {
    system: 'Android (Chrome)',
    steps: [
      <>Tap the <strong className="text-foreground">Menu</strong> icon (three dots) in the top right.</>,
      <>
        Tap <strong className="text-foreground">Install app</strong> or{' '}
        <strong className="text-foreground">Add to home screen</strong>.
      </>,
    ],
  },
]

export function PWAInstallPrompt() {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center gap-4 bg-background px-5 py-10">
      <div className="mb-2 flex flex-col items-center text-center">
        <span className="mb-4 flex size-14 items-center justify-center rounded-2xl bg-secondary text-secondary-foreground">
          <Smartphone aria-hidden="true" className="size-6" />
        </span>
        <h1 className="text-[28px] leading-tight font-semibold tracking-tight">Install Pelikat runner</h1>
        <p className="mt-2 text-[15px] text-pretty text-muted-foreground">
          The runner experience is designed exclusively as a mobile app.
          Please install this app on your device to access your digital bibs,
          event discovery, and ticket wallet.
        </p>
      </div>

      {GUIDES.map(({ system, steps }) => (
        <SectionCard key={system} title={system}>
          <ol className="flex flex-col gap-3 text-[15px] text-muted-foreground">
            {steps.map((step, i) => (
              <li key={i} className="flex items-start gap-3">
                <span
                  aria-hidden="true"
                  className="flex size-6 shrink-0 items-center justify-center rounded-full bg-secondary text-[13px] font-semibold text-secondary-foreground"
                >
                  {i + 1}
                </span>
                <span>{step}</span>
              </li>
            ))}
          </ol>
        </SectionCard>
      ))}
    </main>
  )
}
