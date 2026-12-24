'use client'

import { useState, useEffect } from 'react'
import { LoaderCircle } from "lucide-react"
import { AdminCard } from '@/components/admin/admin-card'
import { cn } from '@/lib/utils'

interface BucketUsage {
  name: string
  size: number
  fileCount: number
}

interface StorageResponse {
  buckets: BucketUsage[]
  totalSize: number
}

function formatBytes(bytes: number) {
  if (bytes === 0) return '0 B'
  const k = 1024
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB']
  const i = Math.floor(Math.log(bytes) / Math.log(k))
  return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i]
}

export function StorageUsage() {
  const [loading, setLoading] = useState(true)
  const [buckets, setBuckets] = useState<BucketUsage[]>([])
  const [totalSize, setTotalSize] = useState(0)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    async function fetchStorageUsage() {
      try {
        const res = await fetch('/api/admin/storage')
        if (!active) return
        if (!res.ok) {
          setBuckets([])
          setTotalSize(0)
          setError(
            res.status === 401 || res.status === 403
              ? 'Admin authorization required to view storage usage.'
              : 'Unable to fetch storage usage.'
          )
          return
        }
        const data: StorageResponse = await res.json()
        if (!active) return
        setError(null)
        setBuckets(data.buckets)
        setTotalSize(data.totalSize)
      } catch {
        if (!active) return
        setBuckets([])
        setTotalSize(0)
        setError('Unable to fetch storage usage.')
      } finally {
        if (active) setLoading(false)
      }
    }
    fetchStorageUsage()
    return () => {
      active = false
    }
  }, [])

  const maxBucketSize = Math.max(...buckets.map((b) => b.size), 1)

  return (
    <AdminCard
      title="Storage usage"
      action={
        !error && (
          <span className="text-sm tabular-nums text-muted-foreground">
            {loading ? '—' : `${formatBytes(totalSize)} total`}
          </span>
        )
      }
    >
      {loading ? (
        <LoaderCircle aria-label="Loading" className="mx-auto my-6 size-6 animate-spin text-muted-foreground" />
      ) : error ? (
        <p role="alert" className="px-6 py-4 text-center text-sm text-destructive">{error}</p>
      ) : buckets.length === 0 ? (
        <p className="px-6 py-4 text-center text-sm text-muted-foreground">No storage buckets found</p>
      ) : (
        <ul className="flex flex-col gap-4 px-6 pt-1 pb-4">
          {buckets.map((bucket) => (
            <li key={bucket.name} className="flex flex-col gap-1.5">
              <div className="flex flex-wrap items-baseline justify-between gap-x-4 text-sm">
                <span className="font-medium wrap-anywhere">{bucket.name}</span>
                <span className="text-[13px] tabular-nums text-muted-foreground">
                  {formatBytes(bucket.size)} · {bucket.fileCount} files
                </span>
              </div>
              <div aria-hidden="true" className="h-2 overflow-hidden rounded-full bg-muted">
                {/* The largest bucket leads in the accent; the rest stay neutral. */}
                <div
                  className={cn(
                    'h-full rounded-full',
                    bucket.size > 0 && bucket.size === maxBucketSize ? 'bg-primary' : 'bg-muted-foreground/40',
                  )}
                  style={{ width: `${Math.round((bucket.size / maxBucketSize) * 100)}%` }}
                />
              </div>
            </li>
          ))}
        </ul>
      )}
    </AdminCard>
  )
}
