import { Check } from 'lucide-react'
import Link from 'next/link'
import { Button } from '@/components/ui/button'

export default function GoodbyePage() {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col items-center justify-center px-5 py-10 text-center">
      <span className="mb-4 flex size-14 items-center justify-center rounded-2xl bg-secondary text-secondary-foreground">
        <Check aria-hidden="true" className="size-6" />
      </span>
      <h1 className="text-[28px] leading-tight font-semibold tracking-tight">Account deleted</h1>
      <p className="mt-2 text-[15px] text-pretty text-muted-foreground">
        Your account and all associated personal data have been permanently
        removed. Your anonymized event participation records have been
        preserved for event statistics integrity.
      </p>
      <p className="mt-4 text-[15px] text-muted-foreground">Thank you for being part of the Pelikat community.</p>
      <Button asChild size="lg" className="mt-8">
        <Link href="/">Return home</Link>
      </Button>
    </main>
  )
}
