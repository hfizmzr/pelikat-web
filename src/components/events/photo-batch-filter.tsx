'use client'

import { usePhotoManagerNavigation } from '@/components/events/photo-manager-navigation'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'

interface PhotoBatchOption {
  id: string
  label: string
  count: number
}

interface PhotoBatchFilterProps {
  batches: PhotoBatchOption[]
}

export function PhotoBatchFilter({ batches }: PhotoBatchFilterProps) {
  const { activeTab, shown, isPending, navigate } = usePhotoManagerNavigation()

  const handleChange = (value: string) => {
    const nextParams = new URLSearchParams(new URL(window.location.href).searchParams)

    nextParams.delete('reviewPage')
    nextParams.delete('galleryPage')
    nextParams.delete('rejectedPage')

    // A tab tapped a moment ago may not be in the address yet.
    if (shown.tab !== activeTab) nextParams.set('tab', shown.tab)

    if (value === 'all') {
      nextParams.delete('batchId')
    } else {
      nextParams.set('batchId', value)
    }

    const query = nextParams.toString()
    navigate(
      { batchId: value === 'all' ? null : value, reviewPage: 1, galleryPage: 1, rejectedPage: 1 },
      query ? `?${query}` : '?'
    )
  }

  return (
    <div className="flex w-full min-w-0 items-center gap-2.5 sm:w-auto">
      <Label htmlFor="photo-batch" className="shrink-0">Batch</Label>
      <Select value={shown.batchId ?? 'all'} onValueChange={handleChange}>
        <SelectTrigger
          id="photo-batch"
          aria-busy={isPending}
          className="min-w-0 flex-1 bg-card aria-busy:opacity-60 sm:w-[240px] sm:flex-none"
        >
          <SelectValue placeholder="Choose batch" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all">All batches</SelectItem>
          {batches.map((batch) => (
            <SelectItem key={batch.id} value={batch.id}>
              {batch.label} ({batch.count})
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}
