"use client"

import { Pause, Play, Trophy } from "lucide-react"
import { useEffect, useState, useRef, useCallback } from "react"
import { EmptyState } from "@/components/app/empty-state"
import { HeroCard } from "@/components/app/hero-card"
import { Button } from "@/components/ui/button"
import { createClient } from "@/lib/supabase/client"
import { rankWithinFilter } from "@/lib/leaderboard-rank"
import { formatFinishTime } from "@/lib/physical-leaderboard"
import { cn } from "@/lib/utils"

export interface LeaderboardEntry {
  id?: string
  runner_id: string | null
  full_name: string
  gender: string | null
  event_id: string
  total_km: number | null
  rank: number
  category_id?: string | null
  category_name?: string | null
  bib_number?: string | null
  finish_time_sec?: number | null
}

export interface LeaderboardFilters {
  event_id?: string
  gender?: string
  category_id?: string
}

export function LiveLeaderboard({
  initialData,
  currentRunnerId,
  filters,
  publishedIds,
  publishedVirtualIds,
  eventType,
}: {
  initialData: LeaderboardEntry[]
  currentRunnerId: string | undefined
  filters?: LeaderboardFilters
  publishedIds?: string[]
  publishedVirtualIds?: string[]
  eventType?: string | null
}) {
  const supabase = createClient()
  const [entries, setEntries] = useState<LeaderboardEntry[]>(() => initialData)
  const [isLive, setIsLive] = useState(true)
  const channelRef = useRef<ReturnType<typeof supabase.channel> | null>(null)
  // pendingRef: request sequence — only the latest refresh may commit its data.
  const refreshSeq = useRef(0)
  // filterKey: identity of initialData content + active filters, so any
  // edit/delete always re-seeds entries without clobbering realtime refreshes.
  const contentSignature = initialData
    .map((e) => `${e.id ?? e.runner_id ?? ''}:${e.rank}:${e.finish_time_sec ?? ''}:${e.total_km ?? ''}:${e.bib_number ?? ''}`)
    .join(';')
  const dataKey = `${eventType ?? ''}|${filters?.event_id ?? ''}|${filters?.gender ?? ''}|${filters?.category_id ?? ''}|${contentSignature}`
  const prevDataKey = useRef(dataKey)
  const filtersRef = useRef(filters)
  const publishedIdsRef = useRef(publishedIds ?? [])
  const publishedVirtualIdsRef = useRef(publishedVirtualIds ?? publishedIds ?? [])
  const isPhysicalEvent = eventType === "physical"

  useEffect(() => {
    filtersRef.current = filters
  }, [filters])

  useEffect(() => {
    publishedIdsRef.current = publishedIds ?? []
  }, [publishedIds])

  useEffect(() => {
    publishedVirtualIdsRef.current = publishedVirtualIds ?? publishedIds ?? []
  }, [publishedVirtualIds, publishedIds])

  const refreshData = useCallback(async () => {
    // Re-apply the active filters so realtime refreshes don't reset them,
    // and discard the response if filters changed or a newer refresh
    // superseded it (stale results must not overwrite the leaderboard).
    const seq = ++refreshSeq.current
    const f = filtersRef.current ?? {}

    let nextEntries: LeaderboardEntry[] | null = null
    if (!f.event_id && !isPhysicalEvent && publishedIdsRef.current.length > 0) {
      let physicalAll = supabase
        .from("leaderboard_physical")
        .select("*")
        .in("event_id", publishedIdsRef.current)
        .order("rank", { ascending: true })
        .limit(50)
      if (f.gender) physicalAll = physicalAll.eq("gender", f.gender)
      if (f.category_id) physicalAll = physicalAll.eq("category_id", f.category_id)

      const virtualIds = publishedVirtualIdsRef.current
      const virtualPromise = virtualIds.length > 0
        ? (() => {
            let vq = supabase
              .from("leaderboard_virtual")
              .select("*")
              .in("event_id", virtualIds)
              .order("rank", { ascending: true })
              .limit(50)
            if (f.gender) vq = vq.eq("gender", f.gender)
            if (f.category_id) vq = vq.eq("category_id", f.category_id)
            return vq
          })()
        : Promise.resolve({ data: [], error: null })

      const [virtualRes, physicalRes] = await Promise.all([virtualPromise, physicalAll])
      // Do not replace complete rankings with a partial failed refresh.
      if (!virtualRes.error && !physicalRes.error) {
        nextEntries = [
          ...((physicalRes.data ?? []) as LeaderboardEntry[]),
          ...((virtualRes.data ?? []) as LeaderboardEntry[]),
        ]
      }
    } else {
      let query = supabase
        .from(isPhysicalEvent ? "leaderboard_physical" : "leaderboard_virtual")
        .select("*")
        .order("rank", { ascending: true })
        .limit(isPhysicalEvent ? 100 : 50)

      if (f.event_id) {
        query = query.eq("event_id", f.event_id)
      } else if (publishedIdsRef.current.length > 0) {
        // All-events view stays limited to published events (FR-69)
        query = query.in("event_id", publishedIdsRef.current)
      }
      if (f.gender) query = query.eq("gender", f.gender)
      if (f.category_id) query = query.eq("category_id", f.category_id)

      const { data, error } = await query
      if (!error && data) nextEntries = data as LeaderboardEntry[]
    }

    if (nextEntries) {
      const current = filtersRef.current ?? {}
      if (
        refreshSeq.current === seq &&
        current.event_id === (f.event_id ?? undefined) &&
        current.gender === (f.gender ?? undefined) &&
        current.category_id === (f.category_id ?? undefined)
      ) {
        setEntries(nextEntries)
      }
    }
  }, [isPhysicalEvent, supabase])

  useEffect(() => {
    if (isPhysicalEvent) return
    channelRef.current = supabase
      .channel("leaderboard-live")
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "run_logs",
        },
        () => {
          if (isLive) refreshData()
        }
      )
      .subscribe()

    return () => {
      if (channelRef.current) {
        supabase.removeChannel(channelRef.current)
      }
    }
  }, [isLive, isPhysicalEvent, refreshData, supabase])

  useEffect(() => {
    if (dataKey !== prevDataKey.current) {
      setEntries(initialData)
      prevDataKey.current = dataKey
    }
  }, [dataKey, initialData])

  const isNarrowed = Boolean(filters?.gender || filters?.category_id)
  const rankedEntries = isNarrowed ? rankWithinFilter(entries) : entries
  const myStats = currentRunnerId ? rankedEntries.find((e) => e.runner_id === currentRunnerId) : undefined

  return (
    <div className="flex flex-col gap-4">
      {myStats && (
        <HeroCard tone="event" aria-label="Your result" className="p-5">
          <dl className="flex items-end justify-between gap-4">
            <div>
              <dt className="text-[15px]">Your rank</dt>
              <dd className="mt-1 text-[52px] leading-none font-bold tracking-[-0.04em] tabular-nums">#{myStats.rank}</dd>
            </div>
            <div className="min-w-0 text-right">
              {myStats.finish_time_sec != null ? (
                <>
                  <dt className="text-[15px]">Finish time</dt>
                  <dd className="mt-1 text-[28px] leading-tight font-semibold tabular-nums">
                    {formatFinishTime(myStats.finish_time_sec)}
                  </dd>
                </>
              ) : myStats.total_km != null ? (
                <>
                  <dt className="text-[15px]">Distance</dt>
                  <dd className="mt-1 text-[28px] leading-tight font-semibold tabular-nums">
                    {myStats.total_km}<span className="ml-1 text-base">km</span>
                  </dd>
                </>
              ) : (
                <>
                  <dt className="text-[15px]">Finish time</dt>
                  <dd className="mt-1 text-[28px] leading-tight font-semibold tabular-nums">—</dd>
                </>
              )}
            </div>
          </dl>
        </HeroCard>
      )}

      {!isPhysicalEvent && (
        <div className="flex items-center justify-between gap-3">
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            {isLive && (
              <span aria-hidden="true" className="relative flex size-2">
                <span className="absolute inline-flex size-full animate-ping rounded-full bg-success opacity-75 motion-reduce:animate-none" />
                <span className="relative inline-flex size-2 rounded-full bg-success" />
              </span>
            )}
            {isLive ? "Live updates" : "Paused"}
          </p>
          <Button variant="ghost" onClick={() => setIsLive(!isLive)} className="-mr-3">
            {isLive ? <Pause /> : <Play />}
            {isLive ? "Pause" : "Resume"}
          </Button>
        </div>
      )}

      {rankedEntries.length > 0 ? (
        <ol className="flex flex-col gap-0.5 rounded-3xl bg-card p-2">
          {rankedEntries.map((entry) => {
            const isMe = Boolean(currentRunnerId && entry.runner_id === currentRunnerId)
            const hasFinishTime = entry.finish_time_sec != null
            const subtitle = [
              isMe && "You",
              entry.bib_number ? `BIB ${entry.bib_number}` : null,
              entry.category_name,
              entry.gender === "M" ? "Male" : entry.gender === "F" ? "Female" : entry.gender,
            ]
              .filter(Boolean)
              .join(" · ")
            return (
              <li
                key={entry.id ?? `${entry.runner_id ?? entry.bib_number ?? entry.rank}-${entry.event_id}`}
                className={cn("flex min-h-[60px] items-center gap-3 rounded-2xl px-2 py-1.5", isMe && "bg-secondary text-secondary-foreground")}
              >
                <span
                  className={cn(
                    "flex h-9 min-w-9 shrink-0 items-center justify-center rounded-full px-1.5 text-sm font-semibold tabular-nums",
                    entry.rank <= 3 ? "bg-primary text-primary-foreground" : !isMe && "text-muted-foreground",
                  )}
                >
                  {entry.rank}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="font-semibold wrap-break-word">{entry.full_name}</p>
                  {subtitle && (
                    <p className={cn("text-[13px]", !isMe && "text-muted-foreground")}>
                      {subtitle}
                    </p>
                  )}
                </div>
                <p className="shrink-0 pr-1 font-semibold tabular-nums">
                  {hasFinishTime ? (
                    formatFinishTime(entry.finish_time_sec)
                  ) : entry.total_km != null ? (
                    <>
                      {entry.total_km}
                      <span className={cn("ml-1 text-[13px] font-normal", !isMe && "text-muted-foreground")}>km</span>
                    </>
                  ) : (
                    "—"
                  )}
                </p>
              </li>
            )
          })}
        </ol>
      ) : (
        <EmptyState icon={Trophy} title="No runners yet">
          {isPhysicalEvent
            ? "Official results appear once the organizer publishes them"
            : "Rankings appear once runners log distance"}
        </EmptyState>
      )}
    </div>
  )
}
