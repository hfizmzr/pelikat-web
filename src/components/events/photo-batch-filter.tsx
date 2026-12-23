'use client'

import { useRouter } from 'next/navigation'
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
  selectedBatchId: string | null
}

export function PhotoBatchFilter({
  batches,
  selectedBatchId,
}: PhotoBatchFilterProps) {
  const router = useRouter()

  const handleChange = (value: string) => {
    const nextParams = new URLSearchParams(new URL(window.location.href).searchParams)

    nextParams.delete('reviewPage')
    nextParams.delete('galleryPage')
    nextParams.delete('rejectedPage')

    if (value === 'all') {
      nextParams.delete('batchId')
    } else {
      nextParams.set('batchId', value)
    }

    const query = nextParams.toString()
    router.push(query ? `?${query}` : '?')
  }

  return (
    <div className="flex w-full min-w-0 items-center gap-2.5 sm:w-auto">
      <Label htmlFor="photo-batch" className="shrink-0">Batch</Label>
      <Select value={selectedBatchId ?? 'all'} onValueChange={handleChange}>
        <SelectTrigger id="photo-batch" className="min-w-0 flex-1 bg-card sm:w-[240px] sm:flex-none">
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
