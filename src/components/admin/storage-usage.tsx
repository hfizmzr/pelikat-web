'use client'

import { useState, useEffect } from 'react'
import { HardDrive, Loader2 } from "lucide-react"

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

  // The largest bucket leads in the accent; the rest stay neutral.

  return (
    <div className="rounded-xl bg-card p-5 border border-border/30 flex flex-col gap-4 font-inter">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <HardDrive className="text-primary size-[20px]" />
          <h3 className="font-medium text-foreground text-[15px] font-jakarta">Storage usage</h3>
        </div>
        {!error && (
          <span className="text-[11px] text-muted-foreground font-mono">
            {loading ? '—' : `${formatBytes(totalSize)} total`}
          </span>
        )}
      </div>

      {/* Content */}
      {loading ? (
        <div className="flex items-center justify-center py-6">
          <Loader2 className="h-6 w-6 animate-spin text-primary" />
        </div>
      ) : error ? (
        <p role="alert" className="text-[13px] text-destructive py-4 text-center">{error}</p>
      ) : buckets.length === 0 ? (
        <p className="text-[13px] text-muted-foreground py-4 text-center">No storage buckets found</p>
      ) : (
        <div className="flex flex-col gap-3">
          {buckets.map((bucket) => {
            const pct = Math.round((bucket.size / maxBucketSize) * 100)
            const color = bucket.size > 0 && bucket.size === maxBucketSize ? 'bg-primary' : 'bg-muted-foreground/40'
            return (
              <div key={bucket.name} className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between text-[12px]">
                  <span className="font-medium text-foreground font-inter">{bucket.name}</span>
                  <span className="text-muted-foreground font-mono">
                    {formatBytes(bucket.size)} · {bucket.fileCount} files
                  </span>
                </div>
                <div className="w-full bg-accent rounded-full h-1.5 overflow-hidden">
                  <div
                    className={`${color} h-1.5 rounded-full`}
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </div>
            )
          })}
          <p className="text-[11px] text-muted-foreground font-inter pt-1">
            {buckets.length} storage bucket{buckets.length !== 1 ? "s" : ""}
          </p>
        </div>
      )}
    </div>
  )
}
