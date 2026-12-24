// Covers: FR-72–FR-73 (UC16 order confirmation/status), NFR12 — order status polling

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, waitFor } from '@testing-library/react'

// ── Hoisted mocks ───────────────────────────────────────────────
const h = vi.hoisted(() => ({
  push: vi.fn(),
  refresh: vi.fn(),
}))

// What /api/merch/payment-status (which asks Django and HitPay) answers.
const server = vi.hoisted(() => ({ status: vi.fn() }))

vi.mock('next/navigation', () => {
  // stable router object — Next.js returns one stable instance per
  // snapshot, and the poll effect depends on it
  const router = { push: h.push, replace: vi.fn(), back: vi.fn(), refresh: h.refresh }
  return { useRouter: () => router }
})

vi.mock('@/components/merch/store-actions', () => ({
  cancelMerchCheckout: vi.fn(),
  resumeMerchCheckout: vi.fn(),
  resumeLegacyMerchOrder: vi.fn(),
}))

import { PendingOrderActions } from '@/components/merch/store/pending-order-actions'

function mount(kind: 'checkout' | 'order' = 'checkout') {
  return render(<PendingOrderActions kind={kind} id="chk-1" expiresAt="2100-01-01T00:00:00Z" />)
}

beforeEach(() => {
  server.status.mockReset().mockResolvedValue('pending')
  h.refresh.mockClear()
  h.push.mockClear()
  vi.stubGlobal('fetch', async (url: string) => {
    const status = await server.status(url)
    return { json: async () => ({ status }) }
  })
  vi.useFakeTimers({ shouldAdvanceTime: true })
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('pending merch order status polling', () => {
  it('stops polling and re-renders server data once the status leaves pending', async () => {
    mount()
    expect(screen.getByText('Continue to payment')).toBeInTheDocument()

    // the first check runs at once: the runner may just be back from HitPay
    expect(server.status).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(3000)
    // still pending → keep watching; no server rerender was triggered yet
    expect(server.status).toHaveBeenCalledTimes(2)
    expect(h.refresh).not.toHaveBeenCalled()

    server.status.mockResolvedValue('paid')
    await vi.advanceTimersByTimeAsync(3000)
    await waitFor(() => expect(h.refresh).toHaveBeenCalledTimes(1))

    await vi.advanceTimersByTimeAsync(15000)
    // watcher stopped immediately after the confirmed status: no extra
    // checks, and the pending UI was never locally flipped
    expect(server.status).toHaveBeenCalledTimes(3)
    expect(h.refresh).toHaveBeenCalledTimes(1)
  })

  it('keeps watching after a check that fails', async () => {
    server.status.mockRejectedValueOnce(new Error('offline'))
    mount()
    server.status.mockResolvedValue('paid')
    await vi.advanceTimersByTimeAsync(3000)
    await waitFor(() => expect(h.refresh).toHaveBeenCalledTimes(1))
  })

  it('does not refresh after the runner left the page', async () => {
    let answer: (status: string) => void = () => {}
    server.status.mockReturnValue(new Promise<string>((resolve) => { answer = resolve }))
    mount()
    cleanup()
    answer('paid')
    await vi.advanceTimersByTimeAsync(3000)
    expect(h.refresh).not.toHaveBeenCalled()
  })

  it('never flips the UI itself while the server still says pending', async () => {
    mount()
    for (let i = 0; i < 3; i++) await vi.advanceTimersByTimeAsync(3000)
    // only the server render decides the UI — until it confirms, the
    // pending actions remain and no rerender is forced
    expect(screen.getByText('Continue to payment')).toBeInTheDocument()
    expect(h.refresh).not.toHaveBeenCalled()
  })

  it('caps at 10 attempts (no infinite polling)', async () => {
    mount()
    await vi.advanceTimersByTimeAsync(60000)
    expect(server.status).toHaveBeenCalledTimes(10)
    expect(h.refresh).not.toHaveBeenCalled()
  })

  it('asks about the checkout, or about a pre-098 order', async () => {
    mount('checkout')
    expect(server.status).toHaveBeenLastCalledWith('/api/merch/payment-status?kind=checkout&id=chk-1')
    cleanup()

    mount('order')
    expect(server.status).toHaveBeenLastCalledWith('/api/merch/payment-status?kind=order&id=chk-1')
    expect(screen.getByText('Cancel order')).toBeInTheDocument()
  })
})
