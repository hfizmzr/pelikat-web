'use client'

import { ArrowRight, Search } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'

const COMMANDS = [
  { label: 'Go to overview', href: '/organizer' },
  { label: 'Go to events', href: '/organizer/events' },
  { label: 'Create new event', href: '/organizer/events/new' },
  { label: 'Go to runners', href: '/organizer/runners' },
  { label: 'Go to kit collection', href: '/organizer/repc' },
  { label: 'Go to finance', href: '/organizer/financial' },
  { label: 'Go to analytics', href: '/organizer/analytics' },
  { label: 'Go to merch', href: '/organizer/merch' },
  { label: 'Go to notifications', href: '/organizer/notifications' },
  { label: 'Go to settings', href: '/organizer/settings' },
]

/** Search field that opens the page finder; Ctrl/Cmd+K opens it too. */
export function CommandPalette() {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const matches = COMMANDS.filter((c) => c.label.toLowerCase().includes(query.trim().toLowerCase()))

  const change = (next: boolean) => {
    setOpen(next)
    setQuery('')
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setQuery('')
        setOpen((o) => !o)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const go = (href: string) => {
    change(false)
    router.push(href)
  }

  return (
    <>
      <button
        type="button"
        onClick={() => change(true)}
        aria-keyshortcuts="Control+K Meta+K"
        className="flex min-h-12 w-full cursor-pointer items-center gap-3 rounded-full bg-card px-5 text-[15px] text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 sm:w-72"
      >
        <Search className="size-5 shrink-0" aria-hidden="true" />
        <span className="flex-1 text-left">Find a page</span>
        <kbd aria-hidden="true" className="font-sans text-[13px]">Ctrl K</kbd>
      </button>

      <Dialog open={open} onOpenChange={change}>
        <DialogContent className="top-[15dvh] translate-y-0 gap-0 overflow-hidden p-0 sm:max-w-lg">
          <DialogTitle className="sr-only">Find a page</DialogTitle>
          <DialogDescription className="sr-only">Type to filter the list, then press Enter to open the first match.</DialogDescription>
          <div className="flex min-h-14 items-center gap-3 border-b border-border pr-14 pl-5">
            <Search className="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && matches[0]) go(matches[0].href)
              }}
              aria-label="Find a page"
              placeholder="Runners, finance, settings…"
              className="min-w-0 flex-1 bg-transparent text-base text-foreground outline-none placeholder:text-muted-foreground"
            />
          </div>
          <div className="max-h-80 overflow-y-auto p-2">
            {matches.map((c) => (
              <button
                key={c.href}
                type="button"
                onClick={() => go(c.href)}
                className="flex min-h-11 w-full cursor-pointer items-center justify-between rounded-xl px-3 text-left text-[15px] text-foreground outline-none transition-colors hover:bg-muted focus-visible:bg-muted focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset"
              >
                {c.label}
                <ArrowRight className="size-4 text-muted-foreground" aria-hidden="true" />
              </button>
            ))}
            {matches.length === 0 && (
              <p role="status" className="px-4 py-6 text-center text-[14px] text-muted-foreground">No page matches that</p>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
