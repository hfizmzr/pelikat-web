// Covers: run share card wiring on the run-log page (plan 2026-11-21-run-share-card Task 4)

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import type { ReactElement } from 'react'

const h = vi.hoisted(() => ({
  profileId: 'prof-1',
  logs: [] as unknown[],
  rpcResult: { data: null as unknown, error: null as unknown },
  rpcArgs: [] as Record<string, unknown>[],
  shareProps: [] as Record<string, unknown>[],
  drawRunCard: vi.fn(),
  cardToBlob: vi.fn(),
  uploadRunCard: vi.fn(),
}))

const AUTH = { user: { id: 'auth-user-1' }, loading: false }

vi.mock('@/hooks/use-auth', () => ({
  // Stable identity — real useAuth returns state-bound objects; a fresh object
  // per render would retrigger the page's [user, supabase] fetch effect.
  useAuth: () => AUTH,
}))

vi.mock('@/lib/supabase/client', () => {
  // Stable singleton — the real createBrowserClient caches one instance, and a
  // fresh object per render would make the page's [user, supabase] effect
  // refetch (and reset history state) after every re-render.
  const client = {
    from: (table: string) => {
      const b = {
        select: () => b,
        eq: () => b,
        order: () => b,
        single: async () =>
          table === 'runner_profiles' ? { data: { id: h.profileId }, error: null } : { data: null, error: null },
        then: (resolve: (v: unknown) => void) =>
          Promise.resolve({ data: h.logs, error: null }).then(resolve),
      }
      return b
    },
    rpc: (fn: string, args: Record<string, unknown>) => {
      h.rpcArgs.push(args)
      return Promise.resolve(h.rpcResult)
    },
  }
  return { createClient: () => client }
})

vi.mock('next/dynamic', () => ({
  default: () => () => <div data-testid="route-map-stub" />,
}))

vi.mock('@/components/gamification/run-share-card', () => ({
  RunShareCard: (props: Record<string, unknown>): ReactElement => {
    h.shareProps.push(props)
    return <button data-testid="share-card-btn">View share card</button>
  },
}))

vi.mock('@/lib/run-card', () => ({
  drawRunCard: h.drawRunCard,
  cardToBlob: h.cardToBlob,
  uploadRunCard: h.uploadRunCard,
}))

vi.mock('@/lib/badges', () => ({
  evaluateBadges: vi.fn(async () => ({ awarded: [] })),
}))

import RunnerRunLogPage from '@/app/runner/run-log/page'

const GPS_POINTS = [
  { lat: 3.1, lon: 101.6, ts: 0 },
  { lat: 3.1001, lon: 101.6002, ts: 1000 },
]

const GPS_RUN = {
  id: 'run-gps',
  runner_id: 'prof-1',
  event_id: null,
  distance_km: 5.02,
  duration_sec: 1595,
  pace_min_km: 5.3,
  gps_data: GPS_POINTS,
  logged_at: '2026-11-20T10:00:00Z',
}

const MANUAL_RUN = {
  id: 'run-manual',
  runner_id: 'prof-1',
  event_id: null,
  distance_km: 3.1,
  duration_sec: 900,
  pace_min_km: 4.84,
  gps_data: null,
  logged_at: '2026-11-19T10:00:00Z',
}

beforeEach(() => {
  localStorage.clear()
  h.logs = []
  h.rpcArgs = []
  h.rpcResult = { data: null, error: null }
  h.shareProps = []
  h.drawRunCard.mockClear()
  h.cardToBlob.mockReset()
  h.uploadRunCard.mockReset()
})

/** The page's labels aren't htmlFor-linked; number inputs render in a fixed
 * order: [distance, hours, minutes, seconds]. */
function fillRunForm(distance: string, minutes: string, seconds: string) {
  const inputs = screen.getAllByRole('spinbutton')
  fireEvent.change(inputs[0], { target: { value: distance } })
  fireEvent.change(inputs[2], { target: { value: minutes } })
  fireEvent.change(inputs[3], { target: { value: seconds } })
}

describe('run-log page share card wiring', () => {
  it('renders a share button only for history rows with non-empty gps_data', async () => {
    h.logs = [GPS_RUN, MANUAL_RUN]
    render(<RunnerRunLogPage />)
    await waitFor(() => expect(screen.getAllByTestId('share-card-btn')).toHaveLength(1))

    const props = h.shareProps[0]
    expect(props.runId).toBe('run-gps')
    expect(props.distanceKm).toBe(5.02)
    expect(props.durationSec).toBe(1595)
    expect(props.paceMinKm).toBe(5.3)
    expect(props.gpsPoints).toEqual(GPS_POINTS)
  })

  it('renders the share button under the route card after a tracked save', async () => {
    localStorage.setItem(
      'tracker_result',
      JSON.stringify({ distance_km: 5.02, duration_sec: 1595, pace_min_km: 5.3, gps_points: GPS_POINTS }),
    )
    h.rpcResult = {
      data: { id: 'run-new', distance_km: 5.02, duration_sec: 1595, pace_min_km: 5.3, gps_data: GPS_POINTS },
      error: null,
    }
    render(<RunnerRunLogPage />)
    await screen.findByRole("button", { name: /log run/i })

    fillRunForm('5.02', '26', '35')
    fireEvent.click(screen.getByRole('button', { name: /log run/i }))

    await waitFor(() => expect(h.rpcArgs).toHaveLength(1))
    expect(h.rpcArgs[0].p_gps_data).toEqual(GPS_POINTS)
    // 2 buttons: the route-card share card AND the new history row's card.
    await waitFor(() => expect(screen.getAllByTestId('share-card-btn')).toHaveLength(2))
    const savedCard = h.shareProps.find((p) => p.runId === 'run-new')
    expect(savedCard?.gpsPoints).toEqual(GPS_POINTS)
  })

  it('renders no share button after a manual save (no GPS points)', async () => {
    h.rpcResult = {
      data: { id: 'run-manual-2', distance_km: 5, duration_sec: 1500, pace_min_km: 5, gps_data: null },
      error: null,
    }
    render(<RunnerRunLogPage />)
    await screen.findByRole("button", { name: /log run/i })

    fillRunForm('5', '25', '0')
    fireEvent.click(screen.getByRole('button', { name: /log run/i }))

    await waitFor(() => expect(h.rpcArgs).toHaveLength(1))
    expect(h.rpcArgs[0].p_gps_data).toBeNull()
    expect(screen.queryByTestId('share-card-btn')).not.toBeInTheDocument()
  })

  it('auto-saves the card to storage after a tracked save (fire-and-forget)', async () => {
    localStorage.setItem(
      'tracker_result',
      JSON.stringify({ distance_km: 5.02, duration_sec: 1595, pace_min_km: 5.3, gps_points: GPS_POINTS }),
    )
    h.rpcResult = {
      data: { id: 'run-new', distance_km: 5.02, duration_sec: 1595, pace_min_km: 5.3, gps_data: GPS_POINTS },
      error: null,
    }
    h.cardToBlob.mockResolvedValue(new Blob(['png'], { type: 'image/png' }))
    h.uploadRunCard.mockResolvedValue(undefined)
    render(<RunnerRunLogPage />)
    await screen.findByRole("button", { name: /log run/i })

    fillRunForm('5.02', '26', '35')
    fireEvent.click(screen.getByRole('button', { name: /log run/i }))

    await waitFor(() => expect(h.drawRunCard).toHaveBeenCalledTimes(1))
    expect(h.drawRunCard).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ distanceKm: 5.02, durationSec: 1595, gpsPoints: GPS_POINTS }),
    )
    // The storage folder key is the AUTH user id (RLS convention), not the profile id.
    await waitFor(() =>
      expect(h.uploadRunCard).toHaveBeenCalledWith('auth-user-1', 'run-new', expect.any(Blob)),
    )
  })

  it('does not pair a manual save with the previous tracked run\'s route', async () => {
    localStorage.setItem(
      'tracker_result',
      JSON.stringify({ distance_km: 5.02, duration_sec: 1595, pace_min_km: 5.3, gps_points: GPS_POINTS }),
    )
    h.rpcResult = {
      data: { id: 'run-new', distance_km: 5.02, duration_sec: 1595, pace_min_km: 5.3, gps_data: GPS_POINTS },
      error: null,
    }
    render(<RunnerRunLogPage />)
    await screen.findByRole('button', { name: /log run/i })

    fillRunForm('5.02', '26', '35')
    fireEvent.click(screen.getByRole('button', { name: /log run/i }))
    // 2 buttons: route-card card + run-new's history row card.
    await waitFor(() => expect(screen.getAllByTestId('share-card-btn')).toHaveLength(2))
    expect(h.shareProps.some((p) => p.runId === 'run-new')).toBe(true)

    // Manual save right after: gpsTrackDataRef is empty, the route card is
    // still on screen, but the share card must gate on the SAVED run's own
    // gps_data — not the old route still held in gpsRoutePoints.
    h.rpcArgs = []
    h.rpcResult = {
      data: { id: 'run-manual-2', distance_km: 3, duration_sec: 1500, pace_min_km: 8.33, gps_data: null },
      error: null,
    }
    fillRunForm('3', '25', '0')
    fireEvent.click(screen.getByRole('button', { name: /log run/i }))
    await waitFor(() => expect(h.rpcArgs).toHaveLength(1))
    expect(h.rpcArgs[0].p_gps_data).toBeNull()

    // Manual run gets NO share card even though the old route card is still
    // on screen: the card gates on the saved run's own gps_data. Only the
    // run-new history row's card remains.
    await waitFor(() => expect(screen.getAllByTestId('share-card-btn')).toHaveLength(1))
    expect(h.shareProps.some((p) => p.runId === 'run-manual-2')).toBe(false)
  })

  it('an auto-save failure never breaks the save flow', async () => {
    localStorage.setItem(
      'tracker_result',
      JSON.stringify({ distance_km: 5.02, duration_sec: 1595, pace_min_km: 5.3, gps_points: GPS_POINTS }),
    )
    h.rpcResult = {
      data: { id: 'run-new', distance_km: 5.02, duration_sec: 1595, pace_min_km: 5.3, gps_data: GPS_POINTS },
      error: null,
    }
    h.cardToBlob.mockResolvedValue(new Blob(['png'], { type: 'image/png' }))
    h.uploadRunCard.mockRejectedValue(new Error('storage down'))
    render(<RunnerRunLogPage />)
    await screen.findByRole("button", { name: /log run/i })

    fillRunForm('5.02', '26', '35')
    fireEvent.click(screen.getByRole('button', { name: /log run/i }))

    // Save UX completes: share cards still render (route card + run-new history
    // row), form reset, no error banner.
    await waitFor(() => expect(screen.getAllByTestId('share-card-btn')).toHaveLength(2))
    await waitFor(() => expect(screen.getAllByRole('spinbutton')[0]).toHaveValue(null))
    expect(screen.queryByText(/failed to log run/i)).not.toBeInTheDocument()
  })
})

describe('run-log page unsaved GPS run', () => {
  it('says a tracked run is not saved until it is logged', async () => {
    localStorage.setItem(
      'tracker_result',
      JSON.stringify({ distance_km: 5.02, duration_sec: 1595, pace_min_km: 5.3, gps_points: GPS_POINTS }),
    )
    h.rpcResult = { data: GPS_RUN, error: null }
    render(<RunnerRunLogPage />)
    expect(await screen.findByText('Your GPS run is not saved yet.')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Log run' }))
    await waitFor(() => expect(screen.queryByText('Your GPS run is not saved yet.')).toBeNull())
    expect(h.rpcArgs[0].p_gps_data).toEqual(GPS_POINTS)
  })

  it('keeps saying so when saving fails', async () => {
    localStorage.setItem(
      'tracker_result',
      JSON.stringify({ distance_km: 5.02, duration_sec: 1595, pace_min_km: 5.3, gps_points: GPS_POINTS }),
    )
    h.rpcResult = { data: null, error: { message: 'Network down' } }
    render(<RunnerRunLogPage />)
    fireEvent.click(await screen.findByRole('button', { name: 'Log run' }))
    expect(await screen.findByText('Network down')).toBeInTheDocument()
    expect(screen.getByText('Your GPS run is not saved yet.')).toBeInTheDocument()
  })

  it('warns when part of the route is missing', async () => {
    localStorage.setItem(
      'tracker_result',
      JSON.stringify({ distance_km: 5.02, duration_sec: 1595, pace_min_km: 5.3, gps_points: GPS_POINTS, route_incomplete: true }),
    )
    render(<RunnerRunLogPage />)
    expect(await screen.findByText(/Part of your route was not recorded/)).toBeInTheDocument()
  })

  it('does not show for a run typed by hand', async () => {
    render(<RunnerRunLogPage />)
    await screen.findByRole('button', { name: 'Log run' })
    expect(screen.queryByText('Your GPS run is not saved yet.')).toBeNull()
  })
})
