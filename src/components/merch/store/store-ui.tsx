import { Shirt, type LucideIcon } from "lucide-react"
import { StatusTag } from '@/components/ui/status-tag'
import {
  MERCH_ORDER_STATUS_META,
  MERCH_RUNNER_STATUS_META,
  merchImageUrl,
  type MerchOrderStatus,
} from '@/lib/merch'
import { cn } from '@/lib/utils'

export function OrderStatusChip({ status }: { status: MerchOrderStatus }) {
  const { label, icon } = MERCH_RUNNER_STATUS_META[status]
  return (
    <StatusTag tone={MERCH_ORDER_STATUS_META[status].tone} icon={icon}>
      {label}
    </StatusTag>
  )
}

export function ProductThumb({
  imagePath,
  name,
  className,
}: {
  imagePath: string | null
  name: string
  className?: string
}) {
  const url = merchImageUrl(imagePath)
  return (
    <span className={cn('flex items-center justify-center overflow-hidden bg-secondary text-secondary-foreground', className)}>
      {url ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={url} alt={name} className="h-full w-full object-cover" loading="lazy" />
      ) : (
        <Shirt aria-hidden="true" className="size-7" strokeWidth={1.75} />
      )}
    </span>
  )
}

const NOTICE_TONES = {
  info: 'bg-secondary text-secondary-foreground',
  warn: 'bg-attention text-attention-foreground',
  error: 'bg-destructive/10 text-destructive',
  success: 'bg-success/12 text-success',
}

export function Notice({
  tone,
  icon: Icon,
  children,
}: {
  tone: keyof typeof NOTICE_TONES
  icon: LucideIcon
  children: React.ReactNode
}) {
  return (
    <div className={cn('flex items-start gap-3 rounded-2xl p-4 text-sm', NOTICE_TONES[tone])}>
      <Icon aria-hidden="true" className="mt-px size-[18px] shrink-0" />
      <div className="min-w-0 flex-1 wrap-break-word">{children}</div>
    </div>
  )
}

/** A label and its value on one line. Put them in a <dl>. */
export function DetailRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-4">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-right wrap-anywhere">{children}</dd>
    </div>
  )
}

export function formatOrderDate(value: string) {
  return new Date(value).toLocaleString('en-MY', {
    timeZone: 'Asia/Kuala_Lumpur',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
}
