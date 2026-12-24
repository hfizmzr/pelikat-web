"use client"

import { CircleAlert, Gauge, MapPin, Pause, Play, Ruler, Satellite, Square, X } from "lucide-react"
import { useState, useRef, useCallback, useEffect } from "react"
import Link from "next/link"
import { Notice } from "@/components/app/notice"
import { Button } from "@/components/ui/button"
import { StatusTag } from "@/components/ui/status-tag"
import { useScreenWakeLock } from "@/hooks/use-screen-wake-lock"
import { distanceKm, isGpsSilent, isLostPart, type GpsPoint } from "@/lib/gps-track"
import { cn } from "@/lib/utils"

// Big enough to hit while running.
const control = "h-16 px-4 text-lg [&_svg:not([class*='size-'])]:size-6"

type TrackerState = "idle" | "tracking" | "paused"

interface RunResult {
  distance_km: number
  duration_sec: number
  pace_min_km: number
  gps_points: GpsPoint[]
  /** Part of the route, and its distance, is probably missing. */
  route_incomplete: boolean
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
  const [lostPart, setLostPart] = useState(false)
  const screenStaysOn = useScreenWakeLock(state === "tracking")

  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const geoWatchRef = useRef<number | null>(null)
  const pointsRef = useRef<GpsPoint[]>([])
  const resumedRef = useRef(false)
  const elapsedRef = useRef(0)
  // The timer at the last point, to take back the seconds of a lost part.
  const elapsedAtPointRef = useRef(0)
  const lastShownRef = useRef(0)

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

  useEffect(() => {
    const onChange = () => {
      if (document.visibilityState === "visible") lastShownRef.current = Date.now()
    }
    document.addEventListener("visibilitychange", onChange)
    return () => document.removeEventListener("visibilitychange", onChange)
  }, [])

  const accumulatePoint = useCallback((pt: GpsPoint) => {
    const prev = pointsRef.current.at(-1)
    // After an unlock the browser can hand over a position from before the lock.
    if (prev && pt.ts <= prev.ts) return
    const wasHidden = !!prev && lastShownRef.current > prev.ts
    const gap = !prev ? undefined : resumedRef.current ? "paused" : isLostPart(prev, pt, wasHidden) ? "lost" : undefined
    resumedRef.current = false
    pointsRef.current.push(gap ? { ...pt, gap } : pt)
    setGpsPointCount(pointsRef.current.length)
    // Nobody knows the way taken in a gap, so it adds no distance and no time.
    if (gap === "lost") {
      setLostPart(true)
      elapsedRef.current = elapsedAtPointRef.current
      setElapsed(elapsedRef.current)
    }
    const age = Math.max(0, Math.round((Date.now() - pt.ts) / 1000))
    elapsedAtPointRef.current = Math.max(elapsedAtPointRef.current, elapsedRef.current - age)
    if (prev && !gap) setGpsDistance((d) => d + distanceKm(prev, pt))
  }, [])

  const startWatching = useCallback(() => {
    if ("geolocation" in navigator) {
      geoWatchRef.current = navigator.geolocation.watchPosition(
        (pos) => {
          accumulatePoint({
            lat: pos.coords.latitude,
            lon: pos.coords.longitude,
            ts: pos.timestamp,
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
      elapsedRef.current += 1
      setElapsed(elapsedRef.current)
    }, 1000)
  }, [startWatching])

  const startTracking = useCallback(() => {
    pointsRef.current = []
    setGpsPointCount(0)
    elapsedRef.current = 0
    elapsedAtPointRef.current = 0
    setElapsed(0)
    setGpsDistance(0)
    setLostPart(false)
    resumedRef.current = false

    resume()
  }, [resume])

  // Unlocking the phone and tapping Pause or Finish leaves no time for a new
  // point, so an old last point also means that part of the route is missing.
  const lostSinceLastPoint = useCallback(() => {
    const last = pointsRef.current.at(-1)
    return !!last && isGpsSilent(last.ts, Date.now(), lastShownRef.current > last.ts)
  }, [])

  const pauseTracking = useCallback(() => {
    clearTimers()
    if (lostSinceLastPoint()) setLostPart(true)
    setState("paused")
  }, [clearTimers, lostSinceLastPoint])

  const resumeTracking = useCallback(() => {
    resumedRef.current = true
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
      route_incomplete: lostPart || (state === "tracking" && lostSinceLastPoint()),
    }

    localStorage.setItem("tracker_result", JSON.stringify(result))
    window.location.href = runLogHref
  }, [state, elapsed, gpsDistance, lostPart, lostSinceLastPoint, clearTimers, runLogHref])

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
            <p className="mt-2 text-[15px] text-pretty text-muted-foreground">Keep this screen open while you run. If you lock your phone or switch apps, that part is not recorded.</p>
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
          {lostPart ? (
            <Notice tone="warn" icon={CircleAlert} role="status">
              <span className="font-semibold">Part of your route was not recorded.</span> It is left out of your run. Keep this screen open.
            </Notice>
          ) : (
            state === "tracking" && screenStaysOn === false && (
              <Notice tone="info" icon={CircleAlert} role="status">
                Your phone may turn the screen off by itself. Keep it on, or GPS stops.
              </Notice>
            )
          )}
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
