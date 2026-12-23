// Covers: FR-39/NFR03 offline digital bib — the copy saved when a runner taps through to the page

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BIB_CACHE_NAME, BIB_QR_MARK, clearBibPages, saveBibPage } from '@/lib/bib-cache'

const put = vi.fn()
const remove = vi.fn()
const open = vi.fn(async () => ({ put }))

const answer = (body: string, over: { ok?: boolean; redirected?: boolean } = {}) => {
  const page = { ok: true, redirected: false, ...over, text: async () => body, clone: () => page }
  return page
}
const withQr = `<div ${BIB_QR_MARK}=""><svg></svg></div>`

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal('caches', { open, delete: remove })
  Object.defineProperty(navigator, 'serviceWorker', { value: { ready: Promise.resolve({}) }, configurable: true })
})
afterEach(() => {
  vi.unstubAllGlobals()
  Reflect.deleteProperty(navigator, 'serviceWorker')
})

describe('bib offline copy', () => {
  it('saves the full page where the service worker looks for it', async () => {
    const page = answer(withQr)
    vi.stubGlobal('fetch', vi.fn(async () => page))
    await saveBibPage('/runner/events/e1/bib')
    expect(open).toHaveBeenCalledWith(BIB_CACHE_NAME)
    expect(put).toHaveBeenCalledWith('/runner/events/e1/bib', page)
  })

  it('never replaces the copy with a login page, an error, a page without its QR, or nothing', async () => {
    for (const reply of [
      async () => answer(withQr, { redirected: true }),
      async () => answer(withQr, { ok: false }),
      async () => answer('Secure QR service is unavailable.'),
      async () => { throw new TypeError('offline') },
    ]) {
      vi.stubGlobal('fetch', vi.fn(reply))
      await saveBibPage('/runner/events/e1/bib')
    }
    expect(put).not.toHaveBeenCalled()
  })

  it('is removed on logout', async () => {
    await clearBibPages()
    expect(remove).toHaveBeenCalledWith(BIB_CACHE_NAME)
  })
})
