import type { ReactNode } from 'react'
import { Card } from '@/components/ui/card'
import { cn } from '@/lib/utils'

/** For table columns that only fit on wide cards. Show their content under the first cell instead. */
export const WIDE = 'hidden @3xl:table-cell'

/** A card with a heading, for admin tables and lists. */
export function AdminCard({
  title,
  titleSuffix,
  note,
  action,
  className,
  children,
}: {
  title: string
  /** Right after the heading, such as a count. */
  titleSuffix?: ReactNode
  note?: ReactNode
  /** Next to the heading: a link, a count or a button. */
  action?: ReactNode
  className?: string
  children: ReactNode
}) {
  return (
    <Card className={cn('@container gap-3 pt-5 pb-2', className)}>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-6">
        <div className="min-w-0">
          <div className="flex items-baseline gap-2">
            <h2 className="text-lg leading-snug font-semibold">{title}</h2>
            {titleSuffix}
          </div>
          {note && <p className="text-sm text-muted-foreground">{note}</p>}
        </div>
        {action}
      </div>
      {children}
    </Card>
  )
}
