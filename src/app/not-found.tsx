import Link from 'next/link'
import { BrandLink } from '@/components/brand-mark'
import { Button } from '@/components/ui/button'

// Root 404: unmatched URLs and every notFound() without a closer not-found.
// Renders inside the root layout, so it picks up the app theme and fonts.
export default function NotFound() {
  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <header className="flex h-14 items-center px-4 sm:px-8">
        <BrandLink />
      </header>

      <main className="flex flex-1 items-center justify-center px-4 pb-14">
        <div className="max-w-sm text-center">
          <p className="text-[15px] font-medium tabular-nums text-muted-foreground">404</p>
          <h1 className="mt-2 text-[28px] leading-tight font-semibold tracking-tight">Page not found</h1>
          <p className="mt-2 text-[15px] leading-relaxed text-muted-foreground">
            This link doesn&apos;t lead anywhere. The page may have moved, or the address may be mistyped.
          </p>
          <Button asChild size="lg" className="mt-8">
            <Link href="/">Back to home</Link>
          </Button>
        </div>
      </main>
    </div>
  )
}
