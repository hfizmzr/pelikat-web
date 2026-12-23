'use client'

import { usePathname, useRouter } from 'next/navigation'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { MERCH_SCOPE_ALL, MERCH_SCOPE_STORE, type MerchEventOption } from '@/components/merch/queries'

export function MerchEventPicker({ events, value }: { events: MerchEventOption[]; value: string }) {
  const router = useRouter()
  const pathname = usePathname()

  return (
    <Select
      value={value}
      onValueChange={(id) => router.push(id === MERCH_SCOPE_ALL ? pathname : `${pathname}?event=${id}`)}
    >
      <SelectTrigger className="min-w-0 flex-1 bg-card sm:w-72 sm:flex-none" aria-label="Show merch for">
        <SelectValue placeholder="All merch" />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={MERCH_SCOPE_ALL}>All merch</SelectItem>
        <SelectItem value={MERCH_SCOPE_STORE}>Store-wide (no event)</SelectItem>
        {events.map((event) => (
          <SelectItem key={event.id} value={event.id}>
            {event.name}
            <span className="ml-2 text-[13px] text-muted-foreground">
              {new Date(event.event_date).toLocaleDateString('en-MY', { timeZone: 'Asia/Kuala_Lumpur', day: 'numeric', month: 'short', year: 'numeric' })}
            </span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
