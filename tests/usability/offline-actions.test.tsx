// Covers: FR-39/NFR03 offline page — opens the wanted page once the site answers again

import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, render } from '@testing-library/react'
import { OfflineActions } from '@/components/pwa/offline-actions'

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('keeps asking the site itself, not the saved copies, until it is left', async () => {
  const fetch = vi.fn(async () => { throw new TypeError('no internet') })
  vi.stubGlobal('fetch', fetch)
  const { unmount } = render(<OfflineActions />)
  await act(() => vi.advanceTimersByTimeAsync(10_000))
  expect(fetch).toHaveBeenCalledTimes(2)
  // The service worker only handles GET.
  expect(fetch).toHaveBeenLastCalledWith('/manifest.json', expect.objectContaining({ method: 'HEAD', cache: 'no-store' }))
  unmount()
  await vi.advanceTimersByTimeAsync(10_000)
  expect(fetch).toHaveBeenCalledTimes(2)
})
