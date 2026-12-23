'use client'

import { StatusTag } from '@/components/ui/status-tag'
import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ownerBadgeLabel } from '@/lib/photos'
import { cn } from '@/lib/utils'
import { Progress } from '@/components/ui/progress'
import { Loader2 } from 'lucide-react'
import {
  PHOTO_BATCH_COLUMNS,
  RECENT_PHOTO_BATCH_LIMIT,
  isPhotoBatchActive,
  type PhotoBatch,
} from '@/lib/photo-batches'

const POLL_MS = 3000

interface PhotoBatchListProps {
  eventId: string
  initialBatches: PhotoBatch[]
}

function formatBatchTime(value: string) {
  return new Date(value).toLocaleString('en-MY', {
    timeZone: 'Asia/Kuala_Lumpur',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  })
}

function BatchStatusBadge({ batch }: { batch: PhotoBatch }) {
  if (batch.status === 'completed') {
    return <StatusTag tone="success">Completed</StatusTag>
  }
  return (
    <Badge variant="secondary" className="h-6">
      <Loader2 aria-hidden="true" className="animate-spin" />
      {batch.status === 'queued' ? 'Queued' : 'Processing'}
    </Badge>
  )
}

const STATS: { key: 'auto_tagged' | 'flagged' | 'no_bib' | 'failed'; label: string; tone?: string }[] = [
  { key: 'auto_tagged', label: 'Auto-tagged' },
  { key: 'flagged', label: 'Flagged', tone: 'text-warning' },
  { key: 'no_bib', label: 'No BIB found' },
  { key: 'failed', label: 'Failed', tone: 'text-destructive' },
]

/** Older finished batches stay behind "Show all". */
const COLLAPSED_COUNT = 3

/**
 * Per-batch processing status and stats (FR-20). Polls photo_batches while
 * any batch is still queued/processing, and refreshes the page when one
 * finishes so the review queue and gallery pick up the new tags.
 */
export function PhotoBatchList({ eventId, initialBatches }: PhotoBatchListProps) {
  const router = useRouter()
  // Polled rows are only trusted until the server sends fresh props.
  const [polled, setPolled] = useState<{ from: PhotoBatch[]; rows: PhotoBatch[] } | null>(null)
  const batches = polled && polled.from === initialBatches ? polled.rows : initialBatches
  const [showAll, setShowAll] = useState(false)
  const hasActive = batches.some(isPhotoBatchActive)

  useEffect(() => {
    if (!hasActive) return

    const supabase = createClient()
    let activeIds = new Set(initialBatches.filter(isPhotoBatchActive).map((batch) => batch.id))
    let cancelled = false

    const poll = async () => {
      if (document.hidden) return
      const { data, error } = await supabase
        .from('photo_batches')
        .select(PHOTO_BATCH_COLUMNS)
        .eq('event_id', eventId)
        .order('created_at', { ascending: false })
        .limit(RECENT_PHOTO_BATCH_LIMIT)

      if (cancelled || error || !data) return
      const rows = data as PhotoBatch[]
      setPolled({ from: initialBatches, rows })

      const finished = rows.some((batch) => activeIds.has(batch.id) && !isPhotoBatchActive(batch))
      activeIds = new Set(rows.filter(isPhotoBatchActive).map((batch) => batch.id))
      if (finished) router.refresh()
    }

    const timer = setInterval(poll, POLL_MS)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [eventId, initialBatches, hasActive, router])

  if (batches.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        No processing batches yet. Uploaded photos are tagged automatically in the background.
      </p>
    )
  }

  // A batch that is still running is never hidden.
  const lastActive = batches.findLastIndex(isPhotoBatchActive)
  const visible = showAll ? batches : batches.slice(0, Math.max(COLLAPSED_COUNT, lastActive + 1))

  return (
    <div className="@container space-y-3">
      <ul className="space-y-2">
        {visible.map((batch) => {
          const percent = batch.total > 0 ? Math.round((batch.processed / batch.total) * 100) : 0
          return (
            <li key={batch.id} className="space-y-3 rounded-2xl bg-muted p-4">
              <div>
                <div className="flex items-start justify-between gap-2">
                  <p className="font-medium">
                    {batch.source === 'reprocess' ? 'Reprocess' : 'Upload'} · {formatBatchTime(batch.created_at)}
                  </p>
                  <BatchStatusBadge batch={batch} />
                </div>
                {batch.owner_type && batch.source === 'upload' && (
                  <p className="text-sm wrap-break-word">{ownerBadgeLabel(batch.owner_type, batch.owner_name)}</p>
                )}
                <p className="text-[13px] text-muted-foreground">
                  {batch.processed} of {batch.total} photo{batch.total !== 1 ? 's' : ''} processed · Batch {batch.id.slice(0, 8)}
                </p>
              </div>
              {isPhotoBatchActive(batch) && <Progress value={percent} aria-label="Photos processed" />}
              <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm @xl:grid-cols-4">
                {STATS.map((stat) => (
                  <div key={stat.key} className="flex items-baseline justify-between gap-2">
                    <dt className="text-muted-foreground">{stat.label}</dt>
                    <dd className={cn('font-semibold tabular-nums', batch[stat.key] > 0 && stat.tone)}>{batch[stat.key]}</dd>
                  </div>
                ))}
              </dl>
            </li>
          )
        })}
      </ul>
      {(showAll || visible.length < batches.length) && batches.length > COLLAPSED_COUNT && (
        <Button type="button" variant="ghost" size="sm" className="w-full" onClick={() => setShowAll((value) => !value)}>
          {showAll ? 'Show fewer' : `Show all ${batches.length} batches`}
        </Button>
      )}
    </div>
  )
}
