'use client'

import type { LucideIcon } from 'lucide-react'
import { ArrowRight, BellRing, CheckCheck, Megaphone, Ticket, Trophy } from 'lucide-react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState, useTransition, type ReactNode } from 'react'
import { EmptyState } from '@/components/app/empty-state'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { createClient } from '@/lib/supabase/client'
import { formatMoment } from '@/lib/event-dates'

export interface InboxItem {
  id: string
  kind: 'registration_confirmed' | 'results_published' | 'broadcast' | 'test'
  title: string
  body: string
  url: string | null
  read_at: string | null
  created_at: string
  event_name: string | null
}

const KIND_META: Record<InboxItem['kind'], { icon: LucideIcon; label: string }> = {
  registration_confirmed: { icon: Ticket, label: 'Registration' },
  results_published: { icon: Trophy, label: 'Results' },
  broadcast: { icon: Megaphone, label: 'Organizer' },
  test: { icon: BellRing, label: 'Test' },
}

function timeAgo(iso: string): string {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000)
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)}m ago`
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`
  if (s < 7 * 86400) return `${Math.floor(s / 86400)}d ago`
  return formatMoment(iso, { day: 'numeric', month: 'short' })
}

const RUNNER_EMPTY_TEXT = 'Registration confirmations, results and messages from organizers will show up here.'

export function NotificationList({
  items: initial,
  emptyText = RUNNER_EMPTY_TEXT,
}: {
  items: InboxItem[]
  /** What this inbox is for, shown while it is empty. Defaults to the runner's. */
  emptyText?: ReactNode
}) {
  const router = useRouter()
  const [items, setItems] = useState(initial)
  const [expanded, setExpanded] = useState<string | null>(null)
  const [isPending, startTransition] = useTransition()
  const unread = items.filter((i) => !i.read_at).length

  const markRead = async (ids: string[]) => {
    if (ids.length === 0) return
    const now = new Date().toISOString()
    setItems((prev) => prev.map((i) => (ids.includes(i.id) && !i.read_at ? { ...i, read_at: now } : i)))
    await createClient().from('notifications').update({ read_at: now }).in('id', ids).is('read_at', null)
  }

  const open = (item: InboxItem) => {
    void markRead([item.id])
    // Broadcasts carry the full message here; everything else jumps to its page
    if (item.kind === 'broadcast' || !item.url) {
      setExpanded((cur) => (cur === item.id ? null : item.id))
      return
    }
    router.push(item.url)
  }

  if (items.length === 0) {
    return (
      <EmptyState icon={BellRing} title="No notifications yet">{emptyText}</EmptyState>
    )
  }

  return (
    <section className="flex flex-col gap-3">
      <div className="flex min-h-11 items-center justify-between gap-3">
        <h2 className="text-sm font-medium text-muted-foreground">
          {unread > 0 ? `${unread} unread` : 'All caught up'}
        </h2>
        {unread > 0 && (
          <Button
            variant="ghost"
            onClick={() => startTransition(() => markRead(items.filter((i) => !i.read_at).map((i) => i.id)))}
            disabled={isPending}
            className="-mr-3 text-primary"
          >
            <CheckCheck />
            Mark all read
          </Button>
        )}
      </div>

      <ul className="flex flex-col gap-2">
        {items.map((item) => {
          const meta = KIND_META[item.kind] ?? KIND_META.test
          const Icon = meta.icon
          const isOpen = expanded === item.id
          return (
            <li key={item.id} className="rounded-3xl bg-card">
              <button
                type="button"
                onClick={() => open(item)}
                aria-expanded={item.kind === 'broadcast' ? isOpen : undefined}
                className="flex w-full cursor-pointer gap-3.5 rounded-3xl p-4 text-left outline-none transition-colors hover:bg-muted focus-visible:ring-[3px] focus-visible:ring-ring/50"
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    'flex size-11 shrink-0 items-center justify-center rounded-[14px]',
                    item.read_at ? 'bg-muted text-muted-foreground' : 'bg-secondary text-secondary-foreground',
                  )}
                >
                  <Icon className="size-5" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center justify-between gap-2 text-[13px] text-muted-foreground">
                    <span className="truncate">
                      {meta.label}
                      {item.event_name ? ` · ${item.event_name}` : ''}
                    </span>
                    <span className="flex shrink-0 items-center gap-1.5">
                      {timeAgo(item.created_at)}
                      {!item.read_at && <span role="img" className="size-2 rounded-full bg-primary" aria-label="Unread" />}
                    </span>
                  </span>
                  <span className={cn('mt-0.5 block wrap-break-word', item.read_at ? 'font-medium' : 'font-semibold')}>{item.title}</span>
                  <span
                    className={cn('mt-0.5 block text-sm wrap-break-word whitespace-pre-line text-muted-foreground', !isOpen && 'line-clamp-2')}
                  >
                    {item.body}
                  </span>
                </span>
              </button>
              {isOpen && item.url && (
                <Button asChild variant="link" className="mb-1 ml-[74px] px-0">
                  <Link href={item.url}>
                    Open event
                    <ArrowRight />
                  </Link>
                </Button>
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
