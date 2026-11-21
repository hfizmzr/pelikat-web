'use client'

import { useRouter, useSearchParams, usePathname } from 'next/navigation'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'

interface Event {
  id: string
  name: string
}

interface Category {
  id: string
  name: string
}

export function LeaderboardFilters({
  events,
  categories,
  showCategories,
}: {
  events: Event[]
  categories?: Category[]
  showCategories?: boolean
}) {
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()

  const currentEvent = searchParams.get('event_id') || 'all'
  const currentGender = searchParams.get('gender') || 'all'
  const currentCategory = searchParams.get('category_id') || 'all'

  const updateParams = (key: string, value: string) => {
    const params = new URLSearchParams(searchParams.toString())
    if (value === 'all') {
      params.delete(key)
    } else {
      params.set(key, value)
    }
    // category belongs to the selected event only
    if (key === 'event_id' && params.get('category_id')) {
      params.delete('category_id')
    }
    router.push(`${pathname}?${params.toString()}`)
  }

  return (
    <div className="flex gap-2 flex-1 min-w-0 flex-wrap">
      {/* Triggers use w-0/min-w-0 (overriding the shadcn w-fit base) so flex
      sizing governs and long event names truncate instead of pushing the
      gender select off the max-w-sm container. */}
      <Select value={currentEvent} onValueChange={(v) => updateParams('event_id', v)}>
        <SelectTrigger size="sm" className="flex-[2] w-0 min-w-0 rounded-xl bg-muted text-[13px]">
          <SelectValue className="min-w-0" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all">All events</SelectItem>
          {events.map((e) => (
            <SelectItem key={e.id} value={e.id}>{e.name}</SelectItem>
          ))}
        </SelectContent>
      </Select>

      {showCategories && categories && categories.length > 0 && (
        <Select value={currentCategory} onValueChange={(v) => updateParams('category_id', v)}>
          <SelectTrigger size="sm" className="flex-1 w-0 min-w-0 rounded-xl bg-muted text-[13px]">
            <SelectValue className="min-w-0" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All categories</SelectItem>
            {categories.map((c) => (
              <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}

      <Select value={currentGender} onValueChange={(v) => updateParams('gender', v)}>
        <SelectTrigger size="sm" className="flex-1 w-0 min-w-0 rounded-xl bg-muted text-[13px]">
          <SelectValue className="min-w-0" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all">All</SelectItem>
          <SelectItem value="M">Male</SelectItem>
          <SelectItem value="F">Female</SelectItem>
        </SelectContent>
      </Select>
    </div>
  )
}
