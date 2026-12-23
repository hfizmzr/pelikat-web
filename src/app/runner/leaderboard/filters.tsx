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

  const hasCategories = !!showCategories && !!categories?.length

  return (
    // Category and gender share a row while both fit; min-w-0 lets a long name shorten.
    <div className="flex flex-wrap gap-2">
      <Select value={currentEvent} onValueChange={(v) => updateParams('event_id', v)}>
        <SelectTrigger aria-label="Event" className="w-full min-w-0 bg-card">
          <SelectValue className="min-w-0" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all">All events</SelectItem>
          {events.map((e) => (
            <SelectItem key={e.id} value={e.id}>{e.name}</SelectItem>
          ))}
        </SelectContent>
      </Select>

      {hasCategories && (
        <Select value={currentCategory} onValueChange={(v) => updateParams('category_id', v)}>
          <SelectTrigger aria-label="Category" className="max-w-full min-w-0 flex-auto bg-card">
            <SelectValue className="min-w-0" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All categories</SelectItem>
            {categories?.map((c) => (
              <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}

      <Select value={currentGender} onValueChange={(v) => updateParams('gender', v)}>
        <SelectTrigger aria-label="Gender" className="max-w-full min-w-0 flex-auto bg-card">
          <SelectValue className="min-w-0" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all">All genders</SelectItem>
          <SelectItem value="M">Male</SelectItem>
          <SelectItem value="F">Female</SelectItem>
        </SelectContent>
      </Select>
    </div>
  )
}
