import { HeroCard } from '@/components/app/hero-card'
import { Progress } from '@/components/ui/progress'

/** Kits handed over so far, out of the runners who are paid or complimentary. */
export function KitsCollected({ collected, total }: { collected: number; total: number }) {
  return (
    <HeroCard aria-label="Kits collected">
      <h2 className="text-lg font-semibold">Kits collected</h2>
      <p className="mt-3 flex flex-wrap items-baseline gap-x-3">
        <span className="text-[72px] leading-[0.9] font-bold tracking-[-0.04em] tabular-nums">{collected.toLocaleString('en-MY')}</span>
        <span className="text-lg font-semibold">of {total.toLocaleString('en-MY')}</span>
      </p>
      <Progress
        aria-label="Kits collected"
        value={total > 0 ? Math.min((collected / total) * 100, 100) : 0}
        className="mt-4 bg-hero-foreground/20 [&_[data-slot=progress-indicator]]:bg-hero-foreground"
      />
    </HeroCard>
  )
}
