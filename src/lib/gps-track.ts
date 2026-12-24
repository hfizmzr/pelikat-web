// GPS tracks: points in time order. A point that comes after a part we did not
// record carries `gap`, so that part is neither drawn nor counted as distance.

export type GpsPoint = {
  lat: number
  lon: number
  ts: number
  /** Why there is no track between the previous point and this one. */
  gap?: 'paused' | 'lost'
}

/** GPS stops while the page is hidden, such as when the phone is locked. */
const HIDDEN_GAP_MS = 15_000
/** With the page open, some phones only report every 20 to 30 seconds. */
const OPEN_GAP_MS = 60_000
/** A shorter jump is a runner who stood still, not a missing part. */
const GPS_GAP_KM = 0.05

export function distanceKm(a: GpsPoint, b: GpsPoint): number {
  const R = 6371
  const dLat = ((b.lat - a.lat) * Math.PI) / 180
  const dLon = ((b.lon - a.lon) * Math.PI) / 180
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLon / 2) ** 2
  return R * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h))
}

/** True when GPS was silent for so long that part of the route may be missing. */
export function isGpsSilent(sinceTs: number, untilTs: number, wasHidden: boolean): boolean {
  return untilTs - sinceTs > (wasHidden ? HIDDEN_GAP_MS : OPEN_GAP_MS)
}

/** True when GPS stopped between two points and the runner moved meanwhile. */
export function isLostPart(prev: GpsPoint, next: GpsPoint, wasHidden: boolean): boolean {
  return isGpsSilent(prev.ts, next.ts, wasHidden) && distanceKm(prev, next) > GPS_GAP_KM
}

/** The recorded stretches of a track, split where a part is missing. */
export function splitAtGaps<T extends { gap?: GpsPoint['gap'] }>(points: T[]): T[][] {
  const parts: T[][] = []
  for (const p of points) {
    if (parts.length === 0 || p.gap) parts.push([p])
    else parts[parts.length - 1].push(p)
  }
  return parts
}
