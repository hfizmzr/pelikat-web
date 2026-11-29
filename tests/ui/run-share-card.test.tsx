// Covers: run share card button + preview dialog (plan 2026-11-21-run-share-card Task 3)

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

const { drawRunCard, cardToBlob, resolvePrimaryColor } = vi.hoisted(() => ({
  drawRunCard: vi.fn(),
  cardToBlob: vi.fn(),
  resolvePrimaryColor: vi.fn(() => '#199a9d'),
}))

vi.mock('@/lib/run-card', () => ({ drawRunCard, cardToBlob, resolvePrimaryColor }))

import { RunShareCard } from '@/components/gamification/run-share-card'

const STATS = { distanceKm: 5.02, durationSec: 1595, paceMinKm: 5.3 }

describe('RunShareCard', () => {
  beforeEach(() => {
    drawRunCard.mockClear()
    drawRunCard.mockImplementation(() => {
      /* stats-only render must not depend on the caller doing anything */
    })
    cardToBlob.mockClear()
    resolvePrimaryColor.mockClear()
    resolvePrimaryColor.mockReturnValue('#199a9d')
  })

  it('renders the trigger button with the share-card label', () => {
    render(<RunShareCard {...STATS} />)
    expect(screen.getByRole('button', { name: /view share card/i })).toBeInTheDocument()
  })

  it('opens the dialog and renders the card via drawRunCard (manual entry, no gpsPoints)', async () => {
    render(<RunShareCard {...STATS} />)
    fireEvent.click(screen.getByRole('button', { name: /view share card/i }))

    await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument())
    expect(drawRunCard).toHaveBeenCalledTimes(1)
    expect(drawRunCard).toHaveBeenCalledWith(
      expect.any(HTMLCanvasElement),
      expect.objectContaining({ ...STATS, primaryColor: '#199a9d' }),
    )
    expect(screen.getByRole('button', { name: /download/i })).toBeInTheDocument()
  })

  it('passes gpsPoints through when the run has a track', async () => {
    const points = [
      { lat: 3.1, lon: 101.6, ts: 0 },
      { lat: 3.1001, lon: 101.6002, ts: 1000 },
    ]
    render(<RunShareCard {...STATS} gpsPoints={points} runId="run-9" />)
    fireEvent.click(screen.getByRole('button', { name: /view share card/i }))

    await waitFor(() => expect(drawRunCard).toHaveBeenCalledTimes(1))
    expect(drawRunCard).toHaveBeenCalledWith(
      expect.any(HTMLCanvasElement),
      expect.objectContaining({ gpsPoints: points }),
    )
  })

  it('closes the dialog without crashing', async () => {
    render(<RunShareCard {...STATS} />)
    fireEvent.click(screen.getByRole('button', { name: /view share card/i }))
    await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument())

    fireEvent.click(screen.getByRole('button', { name: /close/i }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })
})
