"use client"

import { Gauge, MapPin, Pause, Play, Ruler, Satellite, Square, X } from "lucide-react"
import { useState, useRef, useCallback, useEffect } from "react"
import Link from "next/link"
import { Button } from "@/components/ui/button"
import { StatusTag } from "@/components/ui/status-tag"
import { cn } from "@/lib/utils"

// Big enough to hit while running.
const control = "h-16 px-4 text-lg [&_svg:not([class*='size-'])]:size-6"

interface GpsPoint {
  lat: number
  lon: number
  ts: number
}

function haversineDistance(p1: GpsPoint, p2: GpsPoint): number {
  const R = 6371
  const dLat = ((p2.lat - p1.lat) * Math.PI) / 180
  const dLon = ((p2.lon - p1.lon) * Math.PI) / 180
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((p1.lat * Math.PI) / 180) *
      Math.cos((p2.lat * Math.PI) / 180) *
      Math.sin(dLon / 2) ** 2
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
}

type TrackerState = "idle" | "tracking" | "paused"

interface RunResult {
  distance_km: number
  duration_sec: number
  pace_min_km: number
  gps_points: GpsPoint[]
}

function formatTime(secs: number) {
  const h = Math.floor(secs / 3600)
  const m = Math.floor((secs % 3600) / 60)
  const s = secs % 60
  const mm = m.toString().padStart(2, "0")
  const ss = s.toString().padStart(2, "0")
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`
}

export default function RunnerTracker() {
  // Event linking: propagate the ?event= param (virtual-run progress)
  // through to the run-log page's save path. Component is client-only
  // (dynamic ssr:false), so reading the URL in the initializer is safe.
  const [eventParam] = useState(() => new URLSearchParams(window.location.search).get('event'))
  const runLogHref = eventParam ? `/runner/run-log?event=${eventParam}` : '/runner/run-log'
  const [state, setState] = useState<TrackerState>("idle")
  const [elapsed, setElapsed] = useState(0)
  const [gpsDistance, setGpsDistance] = useState(0)
  const [gpsPointCount, setGpsPointCount] = useState(0)
  const [gpsAccuracy, setGpsAccuracy] = useState<number | null>(null)

  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const geoWatchRef = useRef<number | null>(null)
  const pointsRef = useRef<GpsPoint[]>([])

  const clearTimers = useCallback(() => {
    if (timerRef.current) {
      clearInterval(timerRef.current)
      timerRef.current = null
    }
    if (geoWatchRef.current) {
      navigator.geolocation.clearWatch(geoWatchRef.current)
      geoWatchRef.current = null
    }
  }, [])

  useEffect(() => {
    return clearTimers
  }, [clearTimers])

  const accumulatePoint = useCallback((pt: GpsPoint) => {
    pointsRef.current.push(pt)
    setGpsPointCount(pointsRef.current.length)
    if (pointsRef.current.length >= 2) {
      setGpsDistance(
        (d) => d + haversineDistance(pointsRef.current[pointsRef.current.length - 2], pt)
      )
    }
  }, [])

  const startWatching = useCallback(() => {
    if ("geolocation" in navigator) {
      geoWatchRef.current = navigator.geolocation.watchPosition(
        (pos) => {
          accumulatePoint({
            lat: pos.coords.latitude,
            lon: pos.coords.longitude,
            ts: Date.now(),
          })
          setGpsAccuracy(pos.coords.accuracy)
        },
        () => {},
        { enableHighAccuracy: true, maximumAge: 3000, timeout: 15000 }
      )
    }
  }, [accumulatePoint])

  // Shared geo-interval setup used by both start and resume: watch GPS,
  // flip to tracking, and tick the elapsed counter.
  const resume = useCallback(() => {
    startWatching()
    setState("tracking")
    timerRef.current = setInterval(() => {
      setElapsed((prev) => prev + 1)
    }, 1000)
  }, [startWatching])

  const startTracking = useCallback(() => {
    pointsRef.current = []
    setGpsPointCount(0)
    setElapsed(0)
    setGpsDistance(0)

    resume()
  }, [resume])

  const pauseTracking = useCallback(() => {
    clearTimers()
    setState("paused")
  }, [clearTimers])

  const resumeTracking = useCallback(() => {
    resume()
  }, [resume])

  const finishTracking = useCallback(() => {
    clearTimers()
    const durationSec = elapsed
    const distKm = parseFloat(gpsDistance.toFixed(3))
    const pace = durationSec > 0 && distKm > 0 ? durationSec / 60 / distKm : 0

    const result: RunResult = {
      distance_km: distKm,
      duration_sec: durationSec,
      pace_min_km: parseFloat(pace.toFixed(2)),
      gps_points: pointsRef.current,
    }

    localStorage.setItem("tracker_result", JSON.stringify(result))
    window.location.href = runLogHref
  }, [elapsed, gpsDistance, clearTimers, runLogHref])

  const pace =
    elapsed > 0 && gpsDistance > 0
      ? (elapsed / 60 / gpsDistance).toFixed(1)
      : "--"

  const stats = [
    { icon: Ruler, value: gpsDistance.toFixed(2), label: "km" },
    { icon: Gauge, value: pace, label: "min/km" },
    { icon: MapPin, value: gpsPointCount, label: "GPS points" },
  ]

  return (
    <div className="fixed inset-0 bg-background flex flex-col z-[60]">
      <div className="flex items-center justify-between gap-3 px-2 pt-[max(0.5rem,env(safe-area-inset-top))]">
        <Button asChild variant="ghost" size="icon-lg">
          <Link href={runLogHref} aria-label="Close tracker">
            <X className="size-6" />
          </Link>
        </Button>
        <div className="flex items-center gap-2 pr-2">
          {gpsAccuracy !== null && <StatusTag tone="neutral" icon={Satellite}>GPS ±{Math.round(gpsAccuracy)}m</StatusTag>}
          {state === "tracking" && (
            <span className="flex h-6 items-center gap-1.5 rounded-sm bg-destructive/10 px-2 text-[12px] font-medium text-destructive">
              <span aria-hidden="true" className="relative flex size-2.5">
                <span className="absolute inline-flex size-full animate-ping rounded-full bg-destructive opacity-75 motion-reduce:animate-none" />
                <span className="relative inline-flex size-2.5 rounded-full bg-destructive" />
              </span>
              REC
            </span>
          )}
          {state === "paused" && <StatusTag tone="warning" icon={Pause}>Paused</StatusTag>}
        </div>
      </div>

      {state === "idle" ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-8 px-6 text-center">
          <span aria-hidden="true" className="flex size-28 items-center justify-center rounded-[36px] bg-secondary text-secondary-foreground">
            <Satellite className="size-12" />
          </span>
          <div className="max-w-sm">
            <h2 className="text-[28px] leading-tight font-semibold">Ready to run</h2>
            <p className="mt-2 text-[15px] text-pretty text-muted-foreground">Your GPS route is captured while this screen stays open.</p>
          </div>
        </div>
      ) : (
        <div className="mx-auto flex w-full max-w-md flex-1 flex-col items-center justify-center gap-10 px-5">
          <p className="text-[clamp(56px,20vw,88px)] leading-none font-bold tracking-[-0.04em] tabular-nums">{formatTime(elapsed)}</p>
          <div className="grid w-full grid-cols-3 gap-2">
            {stats.map(({ icon: Icon, value, label }) => (
              <div key={label} className="flex flex-col items-center rounded-2xl bg-card px-1 py-4 text-center">
                <Icon aria-hidden="true" className="mb-2 size-5 text-primary" />
                <p className="text-2xl leading-tight font-semibold tabular-nums">{value}</p>
                <p className="mt-0.5 text-[13px] text-muted-foreground">{label}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="mx-auto flex w-full max-w-md gap-3 px-5 pt-4 pb-[max(2.5rem,calc(1.5rem+env(safe-area-inset-bottom)))]">
        {state === "idle" ? (
          <Button onClick={startTracking} className={cn(control, "flex-1")}>
            <Play />
            Start run
          </Button>
        ) : (
          <>
            {state === "tracking" ? (
              <Button variant="secondary" onClick={pauseTracking} className={cn(control, "flex-1")}>
                <Pause />
                Pause
              </Button>
            ) : (
              <Button onClick={resumeTracking} className={cn(control, "flex-1")}>
                <Play />
                Resume
              </Button>
            )}
            <Button variant="destructive" onClick={finishTracking} className={cn(control, "flex-1")}>
              <Square />
              Finish
            </Button>
          </>
        )}
      </div>
    </div>
  )
}
