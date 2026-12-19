import { act, render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, afterEach } from 'vitest'
import { HealthMonitor } from '@/components/admin/health-monitor'

const healthyPayload = {
  status: 'healthy',
  timestamp: '2026-12-19T08:00:00.000Z',
  checks: {
    database: { status: 'healthy', message: 'Database connection successful' },
    auth: { status: 'healthy', message: 'Auth service operational' },
  },
}

describe('HealthMonitor', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('clears a stale healthy snapshot on 401/403 and recovers on a later 200 refresh', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(healthyPayload), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(healthyPayload), { status: 200 }))

    vi.stubGlobal('fetch', fetchMock)

    render(<HealthMonitor />)

    await waitFor(() => {
      expect(screen.getByText('Database connection successful')).toBeInTheDocument()
    })

    fireEvent.click(screen.getByRole('button', { name: /refresh/i }))

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Admin authorization required to check system health.'
      )
    })
    expect(screen.queryByText('Database connection successful')).not.toBeInTheDocument()
    expect(screen.queryByText('Overall status')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /refresh/i }))

    await waitFor(() => {
      expect(screen.getByText('Database connection successful')).toBeInTheDocument()
    })
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('ignores an older overlapping 401 response that resolves after a newer 200 refresh', async () => {
    let resolveFirst!: (res: Response) => void
    let resolveSecond!: (res: Response) => void

    const fetchMock = vi
      .fn()
      .mockReturnValueOnce(new Promise<Response>((resolve) => { resolveFirst = resolve }))
      .mockReturnValueOnce(new Promise<Response>((resolve) => { resolveSecond = resolve }))

    vi.stubGlobal('fetch', fetchMock)

    render(<HealthMonitor />)
    fireEvent.click(screen.getByRole('button', { name: /refresh/i }))

    resolveSecond(new Response(JSON.stringify(healthyPayload), { status: 200 }))
    await waitFor(() => {
      expect(screen.getByText('Database connection successful')).toBeInTheDocument()
    })

    await act(async () => {
      resolveFirst(new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 }))
      await Promise.resolve()
    })
    expect(screen.getByText('Database connection successful')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})
