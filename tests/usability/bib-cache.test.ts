// Covers: FR-39/NFR03 offline digital bib — the copy saved when a runner taps through to the page

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BIB_CACHE_NAME, BIB_QR_MARK, PAGES_OWNER_KEY, clearSavedPages, keepPagesOf, listSavedBibs, saveBibPage } from '@/lib/bib-cache'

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
  vi.stubGlobal('caches', { open, delete: remove, keys: async () => ['serwist-precache-v2-https://x.test/', 'others', BIB_CACHE_NAME] })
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
    await saveBibPage('/runner/events/e1/bib', 'runner-a')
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
      await saveBibPage('/runner/events/e1/bib', 'runner-a')
    }
    expect(put).not.toHaveBeenCalled()
  })

  it('is removed when another account uses this phone, and kept for its own', async () => {
    localStorage.setItem(PAGES_OWNER_KEY, 'runner-a')
    await keepPagesOf('runner-a')
    expect(remove).not.toHaveBeenCalled()
    await Promise.all([keepPagesOf('runner-b'), keepPagesOf('runner-b')])
    expect(remove.mock.calls).toEqual([['others'], [BIB_CACHE_NAME]])
    expect(localStorage.getItem(PAGES_OWNER_KEY)).toBe('runner-b')
  })

  it('is removed on logout with every other saved page, but not the app itself', async () => {
    await clearSavedPages()
    expect(remove.mock.calls).toEqual([['others'], [BIB_CACHE_NAME]])
  })

  it('lists the saved bibs by race name for the offline page', async () => {
    const pages: Record<string, string> = {
      'https://x.test/runner/events/e2/bib': '<title>Night &amp; Day Run - 2027 - Bib Number - Pelikat</title>',
      'https://x.test/runner/events/e1/bib': '<title>City Run - Nombor - Pelikat</title>',
      'https://x.test/runner/events/e3/bib': '<title>Digital BIB - Pelikat</title>',
    }
    const cache = {
      keys: async () => Object.keys(pages).map((url) => ({ url })),
      match: async ({ url }: { url: string }) => ({ text: async () => pages[url] }),
    }
    vi.stubGlobal('caches', { has: async () => true, open: async () => cache })
    expect(await listSavedBibs()).toEqual([
      { path: '/runner/events/e1/bib', eventName: 'City Run' },
      { path: '/runner/events/e2/bib', eventName: 'Night & Day Run - 2027' },
      { path: '/runner/events/e3/bib', eventName: 'Race bib' },
    ])
    vi.stubGlobal('caches', { has: async () => false })
    expect(await listSavedBibs()).toEqual([])
  })
})
