import { render, screen, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, afterEach } from 'vitest'
import { StorageUsage } from '@/components/admin/storage-usage'

describe('StorageUsage', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('shows an authorization alert on 401/403 instead of empty buckets', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 }))
    )

    render(<StorageUsage />)

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Admin authorization required to view storage usage.'
      )
    })
    expect(screen.queryByText('No storage buckets found')).not.toBeInTheDocument()
    expect(screen.queryByText(/total$/i)).not.toBeInTheDocument()
  })

  it('renders bucket usage when the API returns 200', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            buckets: [{ name: 'photos', size: 1024, fileCount: 2 }],
            totalSize: 1024,
          }),
          { status: 200 }
        )
      )
    )

    render(<StorageUsage />)

    await waitFor(() => {
      expect(screen.getByText('photos')).toBeInTheDocument()
    })
    expect(screen.getByText('1 KB total')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('does not flash "0 B" while loading (UAT #35)', () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})))

    render(<StorageUsage />)

    expect(screen.queryByText(/0 B/)).not.toBeInTheDocument()
    expect(screen.getByText('—')).toBeInTheDocument()
  })
})
