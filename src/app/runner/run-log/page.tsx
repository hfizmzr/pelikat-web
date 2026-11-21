'use client'

import { ArrowLeft, CircleAlert, Download, Footprints, History, LoaderCircle, Plus, Satellite, Trash2, Trophy } from "lucide-react"

import { useAuth } from '@/hooks/use-auth'
import { createClient } from '@/lib/supabase/client'
import { evaluateBadges } from '@/lib/badges'
import { useState, useEffect, useRef } from 'react'
import Link from 'next/link'
import dynamic from 'next/dynamic'
import { formatTotalTime } from '@/lib/format-duration'
import { RunShareCard } from '@/components/gamification/run-share-card'
import { drawRunCard, cardToBlob, uploadRunCard, resolvePrimaryColor } from '@/lib/run-card'

const RouteMap = dynamic(
  () => import('@/components/gamification/route-map'),
  { ssr: false }
)

interface GpsPoint {
  lat: number
  lon: number
  ts: number
}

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
            primaryColor: resolvePrimaryColor(),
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

  if (loading) {
    return (
      <div className="flex flex-col w-full min-h-full bg-background items-center justify-center">
        <LoaderCircle className="size-[32px] text-muted-foreground animate-spin" />
      </div>
    )
  }

  return (
    <div className="flex flex-col w-full min-h-full bg-background">
      <header className="sticky top-0 z-40 bg-background/90 backdrop-blur-xl border-b border-border">
        <div className="flex items-center h-14 px-4 pt-safe">
          <Link href="/runner" className="w-10 h-10 flex items-center justify-center rounded-full text-muted-foreground active:bg-card transition-colors -ml-2">
            <ArrowLeft className="size-[24px]" />
          </Link>
          <div className="flex-1 flex flex-col items-center mr-8 truncate">
            <h1 className="text-[16px] font-medium text-foreground leading-tight">
              Run log
            </h1>
          </div>
        </div>
      </header>

      <div className="flex flex-col px-5 py-6 gap-6 max-w-sm w-full mx-auto pb-24">
        
        {/* Below 360px (e.g. 320px phones) three cards leave ~55px for the
            value; tighten padding/gap and step the number down so "573.2 km"
            and "48h 36m" fit instead of truncating. */}
        <div className="grid grid-cols-3 gap-3 max-[359px]:gap-2">
          {[
            { label: 'Distance', value: totalDistance.toFixed(1), unit: 'km' },
            {
              label: 'Time',
              // "48h 36m": h/m styled like Distance's "km" (small, muted) so the
              // total fits a third of a 320px-wide row. Exact time on hover.
              value: formatTotalTime(totalTime).split(/(\d+)/).filter(Boolean).map((part, i) =>
                /^\d+$/.test(part)
                  ? part
                  : <span key={i} className="text-[13px] font-normal text-muted-foreground">{part}</span>
              ),
              unit: '',
              title: formatTime(totalTime),
            },
            { label: 'Runs', value: runLogs.length.toLocaleString(), unit: '' },
          ].map((s) => (
            <div key={s.label} className="rounded-xl border border-border/60 bg-card p-3.5 max-[359px]:p-3">
              <p className="text-[12px] text-muted-foreground">{s.label}</p>
              <p title={s.title} className="mt-1.5 truncate text-[17px] max-[359px]:text-[15px] leading-6 font-medium tabular-nums text-foreground">
                {s.value}{s.unit && <span className="ml-0.5 text-[13px] font-normal text-muted-foreground">{s.unit}</span>}
              </p>
            </div>
          ))}
        </div>

        {gpsRoutePoints.length >= 2 && (
          <section className="bg-card rounded-2xl border border-border/60 overflow-hidden flex flex-col">
            <div className="p-4 border-b border-border/60 flex items-center justify-between">
              <h2 className="text-[14px] font-medium text-foreground">Your last route</h2>
              <span className="font-mono text-[12px] tabular-nums text-muted-foreground">{gpsRoutePoints.length} points</span>
            </div>
            <div className="p-2 aspect-video bg-background">
              <RouteMap points={gpsRoutePoints} />
            </div>
            {/* Gate the share card on the SAVED run's OWN gps_data — the route
                card above keys off gpsRoutePoints, which intentionally outlives
                the save, so a later manual save must not pair the old route
                with its stats. Robust to null/non-array gps_data jsonb. */}
            {lastSavedRun && Array.isArray(lastSavedRun.gps_data) && lastSavedRun.gps_data.length >= 2 && (
              <div className="p-4 border-t border-border/60">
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

        {/* Log a Run */}
        <section className="bg-card rounded-2xl border border-border/60 overflow-hidden flex flex-col">
          <div className="p-4 border-b border-border/60">
            <h2 className="text-[14px] font-medium text-foreground">Log a run</h2>
            {linkedEventId ? (
              <p className="text-[12px] text-muted-foreground">This run counts toward your linked event progress</p>
            ) : (
              <p className="text-[12px] text-muted-foreground">Add your virtual run activity</p>
            )}
          </div>
          
          <div className="p-5 flex flex-col gap-4">
            <Link
              href={linkedEventId ? `/runner/run-log/track?event=${linkedEventId}` : "/runner/run-log/track"}
              className="w-full min-h-11 rounded-[10px] border border-border/60 text-foreground text-[14px] font-medium flex items-center justify-center gap-2 transition-[background-color,transform] hover:bg-accent active:scale-[0.98]"
            >
              <Satellite className="size-4 text-muted-foreground" strokeWidth={1.75} />
              Start GPS tracking
            </Link>

            <div className="w-full h-px bg-accent/40 my-1 relative flex items-center justify-center">
              <span className="bg-card px-2 text-muted-foreground text-[11px] font-medium absolute">or manual</span>
            </div>

            <div className="flex flex-col gap-3">
              <div className="flex flex-col gap-1.5">
                <label className="text-[11px] font-medium text-muted-foreground ml-1">Distance (km)</label>
                <input
                  type="number"
                  step="0.001"
                  placeholder="5.0"
                  value={newRun.distance_km}
                  onChange={(e) => setNewRun({ ...newRun, distance_km: e.target.value })}
                  className="w-full h-12 px-4 rounded-xl bg-muted border border-border text-[14px] text-foreground focus:outline-none focus:border-primary/50"
                />
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div className="flex flex-col gap-1.5">
                  <label className="text-[11px] font-medium text-muted-foreground ml-1">Hrs</label>
                  <input
                    type="number"
                    min="0"
                    value={newRun.duration_hours}
                    onChange={(e) => setNewRun({ ...newRun, duration_hours: e.target.value })}
                    className="w-full h-12 px-3 text-center rounded-xl bg-muted border border-border text-[14px] text-foreground focus:outline-none focus:border-primary/50"
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <label className="text-[11px] font-medium text-muted-foreground ml-1">Min</label>
                  <input
                    type="number"
                    min="0"
                    max="59"
                    value={newRun.duration_minutes}
                    onChange={(e) => setNewRun({ ...newRun, duration_minutes: e.target.value })}
                    className="w-full h-12 px-3 text-center rounded-xl bg-muted border border-border text-[14px] text-foreground focus:outline-none focus:border-primary/50"
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <label className="text-[11px] font-medium text-muted-foreground ml-1">Sec</label>
                  <input
                    type="number"
                    min="0"
                    max="59"
                    value={newRun.duration_seconds}
                    onChange={(e) => setNewRun({ ...newRun, duration_seconds: e.target.value })}
                    className="w-full h-12 px-3 text-center rounded-xl bg-muted border border-border text-[14px] text-foreground focus:outline-none focus:border-primary/50"
                  />
                </div>
              </div>
            </div>

            {logError && (
              <div className="p-3 rounded-lg bg-destructive/10 border border-destructive/30 dark:border-destructive/20 text-destructive text-[12px] flex items-center gap-2">
                <CircleAlert className="size-[16px]" />
                {logError}
              </div>
            )}

            <button
              onClick={handleAddRun}
              disabled={submitting}
              className="w-full py-3.5 mt-2 rounded-xl bg-primary text-primary-foreground text-[14px] font-medium flex items-center justify-center gap-2 active:scale-[0.98] transition-transform disabled:opacity-50"
            >
              {submitting ? (
                <>
                  <LoaderCircle className="size-[18px] animate-spin" />
                  Logging...
                </>
              ) : (
                <>
                  <Plus className="size-[18px]" />
                  Log run
                </>
              )}
            </button>
          </div>
        </section>

        {newBadges.length > 0 && (
          <section className="bg-success/10 border border-success/30 rounded-2xl p-5 flex flex-col gap-4 relative overflow-hidden">
            <div className="flex items-center gap-2 text-success">
              <Trophy className="size-[24px]" />
              <h2 className="text-[16px] font-medium">Badges earned</h2>
            </div>
            <div className="grid grid-cols-2 gap-3 relative z-10">
              {newBadges.map((badge) => (
                <div key={badge.badge_key} className="bg-background/80 p-3 rounded-xl border border-success/20 flex flex-col items-center text-center">
                  <span className="text-[24px] mb-2">{badge.icon}</span>
                  <p className="text-[12px] font-medium text-foreground leading-tight">{badge.name}</p>
                  {badge.cert_url && (
                    <a
                      href={badge.cert_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-2 w-full py-1.5 rounded-md bg-primary text-primary-foreground text-[11px] font-medium flex items-center justify-center gap-1 active:scale-[0.98] transition-transform"
                    >
                      <Download className="size-[12px]" />
                      Download certificate
                    </a>
                  )}
                </div>
              ))}
            </div>
            <button 
              onClick={() => setNewBadges([])}
              className="w-full py-2.5 rounded-lg bg-success/20 text-success text-[12px] font-medium active:scale-[0.98] transition-transform"
            >
              Dismiss
            </button>
          </section>
        )}

        <section className="flex flex-col gap-3">
          <h2 className="text-[16px] font-medium text-foreground ml-1">Run history</h2>
          
          {runLogs.length > 0 ? (
            <div className="flex flex-col gap-3">
              {runLogs.map((log) => (
                <div key={log.id} className="bg-card rounded-xl border border-border/60 p-4">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-3">
                      <div className="size-10 rounded-lg flex items-center justify-center border border-border/60 text-muted-foreground">
                        {log.gps_data ? (
                          <Satellite className="size-[20px]" />
                        ) : (
                          <Footprints className="size-[20px]" />
                        )}
                      </div>
                      <div className="flex flex-col">
                        <span className="text-[15px] font-medium text-foreground">{log.distance_km} km</span>
                        <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                          <span>{formatTime(log.duration_sec)}</span>
                          <span>•</span>
                          <span>{(log.pace_min_km || 0).toFixed(1)} min/km</span>
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-col items-end gap-2">
                      <span className="text-[11px] text-muted-foreground">
                        {new Date(log.logged_at).toLocaleDateString('en-MY', { month: 'short', day: 'numeric' })}
                      </span>
                      <button
                        onClick={() => handleDelete(log.id)}
                        className="w-8 h-8 rounded-full bg-destructive/10 text-destructive flex items-center justify-center active:scale-[0.98] transition-transform"
                      >
                        <Trash2 className="size-[16px]" />
                      </button>
                    </div>
                  </div>
                  {/* Manual entries (no gps_data) get no share button. */}
                  {log.gps_data && log.gps_data.length >= 2 && (
                    <div className="mt-3">
                      <RunShareCard
                        distanceKm={Number(log.distance_km)}
                        durationSec={log.duration_sec}
                        paceMinKm={log.pace_min_km}
                        gpsPoints={log.gps_data}
                        runId={log.id}
                      />
                    </div>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <div className="bg-card rounded-2xl border border-border/60 p-8 flex flex-col items-center text-center">
              <History className="size-[32px] text-muted-foreground/50 mb-2" />
              <p className="text-[13px] text-muted-foreground">No runs logged yet</p>
            </div>
          )}
        </section>

      </div>
    </div>
  )
}
