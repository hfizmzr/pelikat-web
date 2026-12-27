'use client'

import { useRouter } from 'next/navigation'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'

export type PhotoFilterEvent = {
  id: string
  name: string
  event_date: string
}

export function PhotosEventFilter({
  events,
  selectedEventId,
}: {
  events: PhotoFilterEvent[]
  selectedEventId: string
}) {
  const router = useRouter()

  function handleChange(value: string) {
    if (value === 'all') {
      router.push('/runner/photos')
    } else {
      router.push(`/runner/photos?event=${encodeURIComponent(value)}`)
    }
  }

  return (
    <Select value={selectedEventId} onValueChange={handleChange}>
      <SelectTrigger
        aria-label="Filter photos by event"
        className="w-full h-11 bg-card"
      >
        <SelectValue placeholder="All events" />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="all">All events</SelectItem>
        {events.map((event) => (
          <SelectItem key={event.id} value={event.id}>
            {event.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
