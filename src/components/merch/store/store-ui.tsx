import { Shirt } from "lucide-react"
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
