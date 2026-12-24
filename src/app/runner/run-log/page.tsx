'use client'

import { CircleAlert, Download, Footprints, History, Link2, LoaderCircle, Plus, Satellite, Trash2, Trophy } from "lucide-react"

import { useAuth } from '@/hooks/use-auth'
import { createClient } from '@/lib/supabase/client'
import { evaluateBadges } from '@/lib/badges'
import { useState, useEffect, useRef } from 'react'
import Link from 'next/link'
import dynamic from 'next/dynamic'
import { formatTotalTime } from '@/lib/format-duration'
import { EmptyState } from '@/components/app/empty-state'
import { HeroCard } from '@/components/app/hero-card'
import { Notice } from '@/components/app/notice'
import { PageHeader } from '@/components/app/page-header'
import { SectionCard } from '@/components/app/section-card'
import { RunShareCard } from '@/components/gamification/run-share-card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import type { GpsPoint } from '@/lib/gps-track'
import { drawRunCard, cardToBlob, uploadRunCard } from '@/lib/run-card'
import RunLogLoading from './loading'

const RouteMap = dynamic(
  () => import('@/components/gamification/route-map'),
  { ssr: false }
)

interface AwardedBadge {
  badge_key: string
  name: string
  description: string
  icon: string
  cert_url?: string
}

interface RunLogEntry {
  id: string
  runner_id: string
  event_id: string | null
  distance_km: number
  duration_sec: number
  pace_min_km: number
  gps_data: GpsPoint[] | null
  logged_at: string
}

interface RunnerProfile {
  id: string
}

function formatTime(secs: number) {
  const h = Math.floor(secs / 3600)
  const m = Math.floor((secs % 3600) / 60)
  const s = secs % 60
  if (h > 0) return `${h}h ${m}m ${s}s`
  return `${m}m ${s}s`
}

export default function RunnerRunLogPage() {
  const { user } = useAuth()
  const supabase = createClient()

  const [profile, setProfile] = useState<RunnerProfile | null>(null)
  const [runLogs, setRunLogs] = useState<RunLogEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [newBadges, setNewBadges] = useState<AwardedBadge[]>([])
  const [gpsRoutePoints, setGpsRoutePoints] = useState<GpsPoint[]>([])
  // A run from the tracker is only in the form until the runner logs it.
  const [unsavedGpsRun, setUnsavedGpsRun] = useState(false)
  const [routeIncomplete, setRouteIncomplete] = useState(false)
  // The run just saved — powers the share card under the route card.
  const [lastSavedRun, setLastSavedRun] = useState<RunLogEntry | null>(null)

  const [newRun, setNewRun] = useState({
    distance_km: '',
    duration_hours: '0',
    duration_minutes: '0',
    duration_seconds: '0',
  })
  const [logError, setLogError] = useState<string | null>(null)

  // Virtual-event linking: "Log a Run" on the event detail page links
  // here with ?event=<id> — the run then counts toward that event's
  // progress bar / e-cert (068 log_run p_event_id).
  const [linkedEventId, setLinkedEventId] = useState<string | null>(null)

  const gpsTrackDataRef = useRef<GpsPoint[]>([])

  useEffect(() => {
    const fetchData = async () => {
      const { data: profile } = await supabase
        .from('runner_profiles')
        .select('id')
        .eq('user_id', user?.id)
        .single()

      setLinkedEventId(new URLSearchParams(window.location.search).get('event'))

      if (profile) {
        setProfile(profile as RunnerProfile)

        const { data: logs } = await supabase
          .from('run_logs')
          .select('*')
          .eq('runner_id', profile.id)
          .order('logged_at', { ascending: false })

        setRunLogs((logs as RunLogEntry[]) || [])
      }
      setLoading(false)
    }

    if (user) {
      fetchData()
    }
  }, [user, supabase])

  useEffect(() => {
    const raw = localStorage.getItem("tracker_result")
    if (raw) {
      try {
        const data = JSON.parse(raw) as {
          distance_km: number
          duration_sec: number
          pace_min_km: number
          gps_points: GpsPoint[]
          route_incomplete?: boolean
        }

        gpsTrackDataRef.current = data.gps_points || []
        if (data.gps_points && data.gps_points.length >= 2) {
          setGpsRoutePoints(data.gps_points)
        }

        const h = Math.floor(data.duration_sec / 3600)
        const m = Math.floor((data.duration_sec % 3600) / 60)
        const s = data.duration_sec % 60

        setNewRun({
          distance_km: data.distance_km > 0 ? data.distance_km.toFixed(3) : "",
          duration_hours: String(h),
          duration_minutes: String(m),
          duration_seconds: String(s),
        })
        setUnsavedGpsRun(true)
        setRouteIncomplete(data.route_incomplete === true)
      } catch {}
      localStorage.removeItem("tracker_result")
    }
  }, [])

  const handleAddRun = async () => {
    setLogError(null)
    if (!profile) return
    if (!newRun.distance_km || parseFloat(newRun.distance_km) <= 0) {
      setLogError('Distance is required — enter how far you ran.')
      return
    }

    const durationSec =
      parseInt(newRun.duration_hours) * 3600 +
      parseInt(newRun.duration_minutes) * 60 +
      parseInt(newRun.duration_seconds)

    if (durationSec <= 0) {
      setLogError('Enter a time greater than 0.')
      return
    }

    setSubmitting(true)

    // Server-side validation + pace calculation via log_run RPC (FR-61)
    const { data, error } = await supabase.rpc('log_run', {
      p_distance_km: parseFloat(newRun.distance_km),
      p_duration_sec: durationSec,
      p_gps_data: gpsTrackDataRef.current.length > 0 ? gpsTrackDataRef.current : null,
      p_event_id: linkedEventId,
    })

    if (error) {
      setLogError(error.message || 'Failed to log run. Please check your values.')
      setSubmitting(false)
      return
    }

    setRunLogs([data as RunLogEntry, ...runLogs])
    const savedRun = data as RunLogEntry
    setLastSavedRun(savedRun)
    setUnsavedGpsRun(false)
    gpsTrackDataRef.current = []
    // Do NOT clear gpsRoutePoints here — the route card + share button stay
    // visible until the page reloads or a new track starts.

    // Auto-save the share card to storage, strictly fire-and-forget: the save
    // UX above is already complete and any failure here must never surface.
    // NOTE: the storage folder key is the AUTH user id (user.id), not
    // runner_profiles.id — migration 094's RLS gates the run-cards folder on
    // auth.uid (same convention as race-photos/ic-documents).
    if (user?.id && savedRun.gps_data && savedRun.gps_data.length >= 2) {
      void (async () => {
        try {
          const canvas = document.createElement('canvas')
          drawRunCard(canvas, {
            distanceKm: Number(savedRun.distance_km),
            durationSec: savedRun.duration_sec,
            paceMinKm: savedRun.pace_min_km,
            gpsPoints: savedRun.gps_data ?? [],
          })
          const blob = await cardToBlob(canvas)
          await uploadRunCard(user.id, savedRun.id, blob)
        } catch (err) {
          console.error('Run card auto-save failed', err)
        }
      })()
    }

    setNewRun({
      distance_km: '',
      duration_hours: '0',
      duration_minutes: '0',
      duration_seconds: '0',
    })

    try {
      const result = await evaluateBadges(profile.id, null)
      if (result.awarded && result.awarded.length > 0) {
        setNewBadges(result.awarded)
      }
    } catch {}

    setSubmitting(false)
  }

  const handleDelete = async (id: string) => {
    await supabase.from('run_logs').delete().eq('id', id)
    setRunLogs(runLogs.filter((l) => l.id !== id))
  }

  const totalDistance = runLogs.reduce((acc, l) => acc + Number(l.distance_km || 0), 0)
  const totalTime = runLogs.reduce((acc, l) => acc + (l.duration_sec || 0), 0)

  if (loading) return <RunLogLoading />

  const field = (key: keyof typeof newRun, label: string, props: React.ComponentProps<'input'>) => (
    <div className="flex min-w-0 flex-col gap-2">
      <Label htmlFor={`run-${key}`}>{label}</Label>
      <Input
        id={`run-${key}`}
        type="number"
        value={newRun[key]}
        onChange={(e) => setNewRun({ ...newRun, [key]: e.target.value })}
        {...props}
      />
    </div>
  )

  return (
    <div className="flex w-full flex-col pb-6">
      <PageHeader title="Run log" className="px-5 pt-5" />

      <div className="flex w-full flex-col gap-6 px-5 pt-4">
        <HeroCard aria-label="Your totals" className="p-5">
          <p className="text-[15px]">Distance</p>
          <p className="mt-1 text-[52px] leading-none font-bold tracking-[-0.04em] tabular-nums">
            {totalDistance.toFixed(1)}
            <span className="ml-1.5 text-xl font-semibold tracking-normal">km</span>
          </p>
          <dl className="mt-4 flex flex-wrap gap-x-8 gap-y-2">
            {/* Whole hours and minutes; the exact time shows on hover. */}
            <div>
              <dt className="text-sm">Time</dt>
              <dd title={formatTime(totalTime)} className="text-xl font-semibold tabular-nums">{formatTotalTime(totalTime)}</dd>
            </div>
            <div>
              <dt className="text-sm">Runs</dt>
              <dd className="text-xl font-semibold tabular-nums">{runLogs.length.toLocaleString()}</dd>
            </div>
          </dl>
          <Button
            asChild
            size="lg"
            className="mt-5 h-14 w-full bg-hero-foreground text-base text-hero hover:bg-hero-foreground/90 focus-visible:ring-hero-foreground/60"
          >
            <Link href={linkedEventId ? `/runner/run-log/track?event=${linkedEventId}` : "/runner/run-log/track"}>
              <Satellite aria-hidden="true" />
              Start GPS tracking
            </Link>
          </Button>
        </HeroCard>

        {unsavedGpsRun && (
          <Notice tone="warn" icon={CircleAlert} role="status">
            <span className="font-semibold">Your GPS run is not saved yet.</span> Check it below, then tap Log run.
            {routeIncomplete && (
              <p className="mt-2">Part of your route was not recorded. Check the distance and time, and correct them before you log.</p>
            )}
          </Notice>
        )}

        {linkedEventId && (
          <Notice tone="info" icon={Link2}>This run counts toward your linked event progress</Notice>
        )}

        {gpsRoutePoints.length >= 2 && (
          <section aria-labelledby="last-route" className="overflow-hidden rounded-3xl bg-card">
            <div className="flex items-baseline justify-between gap-3 px-5 pt-5 pb-3">
              <h2 id="last-route" className="text-lg leading-snug font-semibold">Your last route</h2>
              <span className="text-[13px] tabular-nums text-muted-foreground">{gpsRoutePoints.length} points</span>
            </div>
            <div className="px-2 pb-2">
              <RouteMap points={gpsRoutePoints} />
            </div>
            {/* Gate the share card on the SAVED run's OWN gps_data — the route
                card above keys off gpsRoutePoints, which intentionally outlives
                the save, so a later manual save must not pair the old route
                with its stats. Robust to null/non-array gps_data jsonb. */}
            {lastSavedRun && Array.isArray(lastSavedRun.gps_data) && lastSavedRun.gps_data.length >= 2 && (
              <div className="px-5 pt-2 pb-5">
                <RunShareCard
                  distanceKm={Number(lastSavedRun.distance_km)}
                  durationSec={lastSavedRun.duration_sec}
                  paceMinKm={lastSavedRun.pace_min_km}
                  gpsPoints={lastSavedRun.gps_data}
                  runId={lastSavedRun.id}
                />
              </div>
            )}
          </section>
        )}

        <SectionCard title="Log a run" description="Enter the distance and time of your run">
          {field('distance_km', 'Distance (km)', { step: '0.001', placeholder: '5.0', inputMode: 'decimal' })}
          <div className="grid grid-cols-3 gap-3">
            {field('duration_hours', 'Hours', { min: '0', inputMode: 'numeric' })}
            {field('duration_minutes', 'Minutes', { min: '0', max: '59', inputMode: 'numeric' })}
            {field('duration_seconds', 'Seconds', { min: '0', max: '59', inputMode: 'numeric' })}
          </div>

          {logError && <Notice tone="error" icon={CircleAlert} role="alert">{logError}</Notice>}

          <Button size="lg" onClick={handleAddRun} disabled={submitting} className="w-full">
            {submitting ? <LoaderCircle className="animate-spin" /> : <Plus />}
            {submitting ? 'Logging...' : 'Log run'}
          </Button>
        </SectionCard>

        {newBadges.length > 0 && (
          <section aria-labelledby="new-badges" role="status" className="flex flex-col gap-4 rounded-3xl bg-attention p-5 text-attention-foreground">
            <h2 id="new-badges" className="flex items-center gap-2.5 text-lg leading-snug font-semibold">
              <Trophy aria-hidden="true" className="size-5 shrink-0" />
              Badges earned
            </h2>
            <ul className="flex flex-col gap-2">
              {newBadges.map((badge) => (
                <li key={badge.badge_key} className="flex flex-col gap-3 rounded-2xl bg-card p-4 text-card-foreground">
                  <p className="flex items-center gap-3 font-semibold">
                    <span aria-hidden="true" className="text-2xl leading-none">{badge.icon}</span>
                    {badge.name}
                  </p>
                  {badge.cert_url && (
                    <Button asChild variant="secondary" className="w-full">
                      <a href={badge.cert_url} target="_blank" rel="noopener noreferrer">
                        <Download />
                        Download certificate
                      </a>
                    </Button>
                  )}
                </li>
              ))}
            </ul>
            <Button
              variant="ghost"
              onClick={() => setNewBadges([])}
              className="hover:bg-attention-foreground/10 hover:text-attention-foreground dark:hover:bg-attention-foreground/10"
            >
              Dismiss
            </Button>
          </section>
        )}

        <section aria-labelledby="run-history" className="flex flex-col gap-2.5">
          <h2 id="run-history" className="text-lg leading-snug font-semibold">Run history</h2>

          {runLogs.length > 0 ? (
            <ul className="flex flex-col gap-2">
              {runLogs.map((log) => {
                const day = new Date(log.logged_at).toLocaleDateString('en-MY', { month: 'short', day: 'numeric' })
                return (
                  <li key={log.id} className="rounded-3xl bg-card py-3 pr-2 pl-4">
                    <div className="flex items-center gap-3.5">
                      <span aria-hidden="true" className="flex size-11 shrink-0 items-center justify-center rounded-[14px] bg-secondary text-secondary-foreground">
                        {log.gps_data ? <Satellite className="size-5" /> : <Footprints className="size-5" />}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="flex items-baseline justify-between gap-2">
                          <span className="font-semibold tabular-nums">{log.distance_km} km</span>
                          <span className="shrink-0 text-[13px] text-muted-foreground">{day}</span>
                        </p>
                        <p className="text-[13px] tabular-nums text-muted-foreground">
                          {formatTime(log.duration_sec)} · {(log.pace_min_km || 0).toFixed(1)} min/km
                        </p>
                      </div>
                      <Button
                        variant="ghost"
                        size="icon"
                        onClick={() => handleDelete(log.id)}
                        aria-label={`Delete run: ${log.distance_km} km, ${day}`}
                        className="text-muted-foreground hover:text-destructive"
                      >
                        <Trash2 />
                      </Button>
                    </div>
                    {/* Manual entries (no gps_data) get no share button. */}
                    {log.gps_data && log.gps_data.length >= 2 && (
                      <div className="mt-3 mb-1 pr-2">
                        <RunShareCard
                          distanceKm={Number(log.distance_km)}
                          durationSec={log.duration_sec}
                          paceMinKm={log.pace_min_km}
                          gpsPoints={log.gps_data}
                          runId={log.id}
                        />
                      </div>
                    )}
                  </li>
                )
              })}
            </ul>
          ) : (
            <EmptyState icon={History} title="No runs logged yet" />
          )}
        </section>
      </div>
    </div>
  )
}
