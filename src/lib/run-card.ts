// Run share card: geometry helpers + canvas rendering (plan 2026-11-21-run-share-card).
// Pure client-side rendering — a 1080×1350 transparent PNG with Distance/Pace/Time
// stats on top and the runner's GPS route in the primary color below.

import { createClient } from '@/lib/supabase/client'

export type GpsPoint = { lat: number; lon: number; ts: number }

const FALLBACK_PRIMARY = '#199a9d'

/** Runtime primary color from the CSS var, with the teal fallback. */
export function resolvePrimaryColor(): string {
  if (typeof window === 'undefined') return FALLBACK_PRIMARY
  return (
    getComputedStyle(document.documentElement).getPropertyValue('--color-primary').trim() ||
    FALLBACK_PRIMARY
  )
}

export type RunCardInput = {
  distanceKm: number
  durationSec: number
  paceMinKm: number
  gpsPoints?: GpsPoint[]
  primaryColor: string
}

const CANVAS_WIDTH = 1080
const CANVAS_HEIGHT = 1350
const PADDING = 80
const ROUTE_LINE_WIDTH = 20
const DEFAULT_MAX_POINTS = 200
const FONT = 'system-ui, sans-serif'

export function formatDistance(distanceKm: number): string {
  return `${distanceKm.toFixed(2)} km`
}

export function formatPace(paceMinKm: number): string {
  // +epsilon absorbs float noise like 5.3 - 5 = 0.2999… * 60 = 17.999….
  const totalSec = Math.floor(paceMinKm * 60 + 1e-9)
  const mins = Math.floor(totalSec / 60)
  const secs = totalSec % 60
  return `${mins}:${String(secs).padStart(2, '0')} /km`
}

export function formatDuration(durationSec: number): string {
  const total = Math.max(0, Math.floor(durationSec))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m ${String(s).padStart(2, '0')}s`
  return `${m}m ${s}s`
}

/**
 * Even-index downsample. The stride widens past 2 only when the raw track is
 * more than twice maxPoints long (a plain stride-2 pass would still exceed the
 * cap, e.g. 5000 points → 2500). The final point is always kept so the route
 * ends where the run ended.
 */
export function simplifyPoints(points: GpsPoint[], maxPoints = DEFAULT_MAX_POINTS): GpsPoint[] {
  if (points.length <= maxPoints) return points
  const stride = Math.ceil(points.length / maxPoints)
  const out: GpsPoint[] = []
  for (let i = 0; i < points.length; i += stride) out.push(points[i])
  const last = points[points.length - 1]
  if (out[out.length - 1] !== last) {
    // Keep the endpoint, but never exceed the cap: replace the last sample
    // when the stride already filled the budget.
    if (out.length < maxPoints) out.push(last)
    else out[out.length - 1] = last
  }
  return out
}

export type PolylineBounds = {
  minLat: number
  maxLat: number
  minLon: number
  maxLon: number
}

/** Null when the track has no drawable extent (< 2 points, or zero movement). */
export function polylineBounds(points: GpsPoint[]): PolylineBounds | null {
  if (points.length < 2) return null
  let minLat = Infinity
  let maxLat = -Infinity
  let minLon = Infinity
  let maxLon = -Infinity
  for (const p of points) {
    if (p.lat < minLat) minLat = p.lat
    if (p.lat > maxLat) maxLat = p.lat
    if (p.lon < minLon) minLon = p.lon
    if (p.lon > maxLon) maxLon = p.lon
  }
  if (minLat === maxLat && minLon === maxLon) return null
  return { minLat, maxLat, minLon, maxLon }
}

/**
 * Renders the share card: transparent background, three stat blocks in the
 * upper half, route polyline in the lower half. Manual-entry runs (no GPS
 * points) and glitchy tracks render stats-only — the route is skipped silently
 * when polylineBounds is null.
 */
export function drawRunCard(canvas: HTMLCanvasElement, input: RunCardInput): void {
  canvas.width = CANVAS_WIDTH
  canvas.height = CANVAS_HEIGHT
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.clearRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT)

  ctx.fillStyle = '#ffffff'
  ctx.textAlign = 'center'
  const blocks = [
    { label: 'Distance', value: formatDistance(input.distanceKm) },
    { label: 'Pace', value: formatPace(input.paceMinKm) },
    { label: 'Time', value: formatDuration(input.durationSec) },
  ]
  const slot = CANVAS_WIDTH / blocks.length
  for (let i = 0; i < blocks.length; i++) {
    const cx = slot * i + slot / 2
    ctx.font = `600 30px ${FONT}`
    ctx.fillText(blocks[i].label, cx, 150)
    ctx.font = `700 72px ${FONT}`
    ctx.fillText(blocks[i].value, cx, 235)
  }

  const points = simplifyPoints(input.gpsPoints ?? [])
  const bounds = polylineBounds(points)
  if (!bounds) return

  const routeLeft = PADDING
  const routeTop = CANVAS_HEIGHT / 2 + PADDING
  const availW = CANVAS_WIDTH - 2 * PADDING
  const availH = CANVAS_HEIGHT - PADDING - routeTop

  // Aspect-correct longitudes by cos(mean lat) so tracks aren't squashed.
  const meanLatRad = ((bounds.minLat + bounds.maxLat) / 2) * (Math.PI / 180)
  const cosLat = Math.cos(meanLatRad)
  const proj = points.map((p) => ({ x: p.lon * cosLat, y: p.lat }))

  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  for (const q of proj) {
    if (q.x < minX) minX = q.x
    if (q.x > maxX) maxX = q.x
    if (q.y < minY) minY = q.y
    if (q.y > maxY) maxY = q.y
  }
  // Epsilon guards: a track that moves only along one axis (e.g. straight
  // east-west) must not divide by zero on the other.
  const EPS = 1e-9
  const spanX = Math.max(maxX - minX, EPS)
  const spanY = Math.max(maxY - minY, EPS)
  const scale = Math.min(availW / spanX, availH / spanY)
  const offsetX = routeLeft + (availW - (maxX - minX) * scale) / 2
  const offsetY = routeTop + (availH - (maxY - minY) * scale) / 2

  ctx.strokeStyle = input.primaryColor
  ctx.lineWidth = ROUTE_LINE_WIDTH
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.beginPath()
  for (let i = 0; i < proj.length; i++) {
    const px = offsetX + (proj[i].x - minX) * scale
    const py = offsetY + (maxY - proj[i].y) * scale // flip Y so north is up
    if (i === 0) ctx.moveTo(px, py)
    else ctx.lineTo(px, py)
  }
  ctx.stroke()
}

export function cardToBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error('Failed to encode run card as PNG'))
        return
      }
      resolve(blob)
    }, 'image/png')
  })
}

export async function uploadRunCard(runnerId: string, runLogId: string, blob: Blob): Promise<void> {
  const supabase = createClient()
  // NOTE: upsert must be OFF on this environment. PostgreSQL 17.6 here has an
  // engine-level RLS bug where INSERT … ON CONFLICT DO UPDATE (what storage's
  // x-upsert does) is rejected for non-owner roles even with permissive
  // policies (verified on a scratch table); a plain INSERT passes fine. Each
  // run card path is unique per run log, so plain inserts suffice; re-uploads
  // of the same run will 409 and surface as a logged-only auto-save error.
  // (The 094 UPDATE policy stays as committed: dead until the PG fix, harmless.)
  const { error } = await supabase.storage
    .from('run-cards')
    .upload(`${runnerId}/${runLogId}.png`, blob, { upsert: false, contentType: 'image/png' })
  if (error) throw new Error(`Failed to upload run card: ${error.message}`)
}
