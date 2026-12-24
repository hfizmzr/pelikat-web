// Covers: FR-63 — the tracker keeps the screen on and leaves out parts it did not record

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import RunnerTracker from '@/components/gamification/runner-tracker'

let onPosition: (pos: unknown) => void
let onRelease: () => void
const release = vi.fn(async () => {})
const sentinel = { release, addEventListener: (_: string, fn: () => void) => void (onRelease = fn) }
const request = vi.fn(async () => sentinel)
const setNavigator = (key: string, value: unknown) =>
  Object.defineProperty(navigator, key, { configurable: true, value })

/** Moves the clock, then reports a position. 0.001 of latitude is about 111 m. */
const walkTo = (lat: number, seconds: number, age = 0) =>
  act(async () => {
    vi.advanceTimersByTime(seconds * 1000)
    onPosition({ coords: { latitude: lat, longitude: 101.6, accuracy: 5 }, timestamp: Date.now() - age * 1000 })
  })
/** The phone is locked for a while, then unlocked. */
const lock = (seconds: number) =>
  act(async () => {
    vi.advanceTimersByTime(seconds * 1000)
    document.dispatchEvent(new Event('visibilitychange'))
  })
const tap = (name: string) => act(async () => void fireEvent.click(screen.getByRole('button', { name })))
const result = () => JSON.parse(localStorage.getItem('tracker_result')!)

beforeEach(() => {
  vi.useFakeTimers()
  localStorage.clear()
  release.mockClear()
  request.mockReset().mockImplementation(async () => sentinel)
  setNavigator('wakeLock', { request })
  setNavigator('geolocation', {
    watchPosition: (ok: typeof onPosition) => {
      onPosition = ok
      return 1
    },
    clearWatch: vi.fn(),
  })
  vi.stubGlobal('location', { search: '', href: '' })
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('RunnerTracker gaps', () => {
  it('counts a normal walk in full', async () => {
    render(<RunnerTracker />)
    await tap('Start run')
    await walkTo(3.1, 1)
    await walkTo(3.101, 5)
    await walkTo(3.102, 5)
    await tap('Finish')
    expect(result().distance_km).toBeCloseTo(0.222, 2)
    expect(result().route_incomplete).toBe(false)
    expect(result().gps_points.some((p: { gap?: string }) => p.gap)).toBe(false)
  })

  it('leaves out a lost part and says so', async () => {
    render(<RunnerTracker />)
    await tap('Start run')
    await walkTo(3.1, 1)
    await walkTo(3.101, 5)
    await walkTo(3.12, 120)
    expect(screen.getByText('Part of your route was not recorded.')).toBeInTheDocument()
    await walkTo(3.121, 5)
    await tap('Finish')
    expect(result().distance_km).toBeCloseTo(0.222, 2)
    expect(result().route_incomplete).toBe(true)
    expect(result().gps_points[2].gap).toBe('lost')
  })

  it('leaves out the way moved during a pause, without a warning', async () => {
    render(<RunnerTracker />)
    await tap('Start run')
    await walkTo(3.1, 1)
    await walkTo(3.101, 5)
    await tap('Pause')
    await tap('Resume')
    await walkTo(3.12, 3)
    await tap('Finish')
    expect(result().distance_km).toBeCloseTo(0.111, 2)
    expect(result().route_incomplete).toBe(false)
    expect(result().gps_points[2].gap).toBe('paused')
  })

  it('marks the route incomplete when GPS had stopped before Finish', async () => {
    render(<RunnerTracker />)
    await tap('Start run')
    await walkTo(3.1, 1)
    await lock(60)
    await tap('Finish')
    expect(result().route_incomplete).toBe(true)
  })

  it('also when Pause comes first', async () => {
    render(<RunnerTracker />)
    await tap('Start run')
    await walkTo(3.1, 1)
    await lock(60)
    await tap('Pause')
    await tap('Finish')
    expect(result().route_incomplete).toBe(true)
  })

  it('counts everything when the phone reports GPS slowly', async () => {
    render(<RunnerTracker />)
    await tap('Start run')
    await walkTo(3.1, 1)
    for (let i = 1; i <= 10; i++) await walkTo(3.1 + i * 0.001, 20)
    await tap('Finish')
    expect(result().distance_km).toBeCloseTo(1.112, 2)
    expect(result().duration_sec).toBe(201)
    expect(result().route_incomplete).toBe(false)
  })

  it('leaves the time of a lost part out too', async () => {
    render(<RunnerTracker />)
    await tap('Start run')
    await walkTo(3.1, 1)
    await walkTo(3.101, 30)
    await lock(240)
    await walkTo(3.12, 1)
    await walkTo(3.121, 30)
    await tap('Finish')
    expect(result().distance_km).toBeCloseTo(0.222, 2)
    expect(result().duration_sec).toBe(61)
  })

  it.each([300, 298])('is not fooled by a position from %i seconds ago after an unlock', async (age) => {
    render(<RunnerTracker />)
    await tap('Start run')
    await walkTo(3.1, 1)
    await lock(300)
    await walkTo(3.1, 0, age)
    await walkTo(3.12, 1)
    await tap('Finish')
    expect(result().distance_km).toBe(0)
    expect(result().duration_sec).toBeLessThanOrEqual(3)
    expect(result().route_incomplete).toBe(true)
  })
})

describe('RunnerTracker screen lock', () => {
  it('keeps the screen on only while tracking, and again after coming back', async () => {
    render(<RunnerTracker />)
    expect(request).not.toHaveBeenCalled()
    await tap('Start run')
    expect(request).toHaveBeenCalledWith('screen')
    await act(async () => void document.dispatchEvent(new Event('visibilitychange')))
    expect(request).toHaveBeenCalledTimes(2)
    await tap('Pause')
    expect(release).toHaveBeenCalled()
  })

  it('says so when the phone takes the lock back during a run', async () => {
    render(<RunnerTracker />)
    await tap('Start run')
    expect(screen.queryByText(/Your phone may turn the screen off/)).toBeNull()
    await act(async () => onRelease())
    expect(screen.getByText(/Your phone may turn the screen off/)).toBeInTheDocument()
  })

  it('asks the runner to keep the screen on when the phone refuses', async () => {
    request.mockRejectedValue(new Error('NotAllowedError'))
    render(<RunnerTracker />)
    await tap('Start run')
    expect(screen.getByText(/Your phone may turn the screen off/)).toBeInTheDocument()
  })
})
