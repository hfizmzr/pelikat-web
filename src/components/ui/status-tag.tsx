import { Check, CircleAlert, Clock, Info, Minus, type LucideIcon } from 'lucide-react'

import { cn } from '@/lib/utils'

export type StatusTone = 'success' | 'warning' | 'destructive' | 'primary' | 'neutral'

const LOOK: Record<StatusTone, { icon: LucideIcon; className: string }> = {
  success: { icon: Check, className: 'bg-success/12 text-success' },
  warning: { icon: Clock, className: 'bg-attention text-attention-foreground' },
  destructive: { icon: CircleAlert, className: 'bg-destructive/10 text-destructive' },
  primary: { icon: Info, className: 'bg-secondary text-secondary-foreground' },
  neutral: { icon: Minus, className: 'bg-muted text-muted-foreground' },
}

// Common statuses across events, registrations, orders and organizers.
const TONE_FOR: Record<string, StatusTone> = {
  published: 'success',
  active: 'success',
  paid: 'success',
  waived: 'success',
  approved: 'success',
  completed: 'success',
  collected: 'success',
  healthy: 'success',
  pending: 'warning',
  review: 'warning',
  pending_review: 'warning',
  processing: 'warning',
  expiring: 'warning',
  degraded: 'warning',
  draft: 'neutral',
  closed: 'neutral',
  inactive: 'neutral',
  expired: 'neutral',
  cancelled: 'destructive',
  rejected: 'destructive',
  failed: 'destructive',
  refunded: 'destructive',
  suspended: 'destructive',
  unhealthy: 'destructive',
}

export function toneFor(status: string | null | undefined): StatusTone {
  return TONE_FOR[(status ?? '').toLowerCase()] ?? 'neutral'
}

/** "pending_review" → "Pending review" */
export function statusLabel(status: string | null | undefined): string {
  const s = (status ?? '').replace(/[_-]+/g, ' ').trim()
  return s ? s.charAt(0).toUpperCase() + s.slice(1).toLowerCase() : '—'
}

/** Registration roles: "vip" → "VIP", "pacer" → "Pacer" */
export function roleLabel(role: string | null | undefined): string {
  return (role ?? '').toLowerCase() === 'vip' ? 'VIP' : statusLabel(role)
}

/** Status as an icon and words on a tint, so it never relies on colour alone. */
export function StatusTag({
  status,
  tone,
  icon,
  children,
  className,
}: {
  status?: string | null
  tone?: StatusTone
  /** Replaces the tone's icon, for tags that name a kind rather than a state. */
  icon?: LucideIcon
  children?: React.ReactNode
  className?: string
}) {
  const look = LOOK[tone ?? toneFor(status)]
  const Icon = icon ?? look.icon
  return (
    <span
      className={cn(
        'inline-flex h-6 shrink-0 items-center gap-1 whitespace-nowrap rounded-sm pr-2.5 pl-2 text-[12px] font-medium',
        look.className,
        className,
      )}
    >
      <Icon className="size-3.5 shrink-0" strokeWidth={2.25} aria-hidden="true" />
      {children ?? statusLabel(status)}
    </span>
  )
}
