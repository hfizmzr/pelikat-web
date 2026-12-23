/** Cache Storage name shared by the service worker (src/app/sw.ts) and the bib page. */
export const BIB_CACHE_NAME = 'bib-pages'

/** Attribute on the bib page's QR code; the page has it only when the QR loaded. */
export const BIB_QR_MARK = 'data-bib-qr'

/** Worth keeping: a real answer that has its QR code. Leaves the response readable. */
export async function isCompleteBibPage(response: Response): Promise<boolean> {
  return response.ok && !response.redirected && (await response.clone().text()).includes(BIB_QR_MARK)
}

/** Whose pages are saved on this phone (a user id, in localStorage). */
export const PAGES_OWNER_KEY = 'pelikat-pages-owner'

/**
 * Removes every page and answer the service worker saved: the bibs, and the
 * account's other pages, which it keeps for when there is no signal. The app's
 * own files (the precache) are the same for everyone and stay.
 */
async function deleteSavedPages() {
  const names = await caches.keys()
  await Promise.all(names.filter((name) => !name.includes('-precache-')).map((name) => caches.delete(name)))
}

/** On logout, so the next person on this phone can't open these pages offline. Never throws. */
export async function clearSavedPages(): Promise<void> {
  try {
    if ('caches' in window) await deleteSavedPages()
  } catch {
    // Storage blocked: nothing was saved either.
  }
}

let ownerCheck: Promise<void> = Promise.resolve()

/**
 * Removes the saved pages unless they belong to this account. Logout clears them
 * too, but a session can also end by itself, and then the next person on this
 * phone must not find them. One check at a time, so none deletes a bib just saved.
 */
export function keepPagesOf(userId: string): Promise<void> {
  ownerCheck = ownerCheck.then(async () => {
    try {
      if (!('caches' in window) || localStorage.getItem(PAGES_OWNER_KEY) === userId) return
      await deleteSavedPages()
      localStorage.setItem(PAGES_OWNER_KEY, userId)
    } catch {
      // Storage blocked: nothing was saved either.
    }
  })
  return ownerCheck
}

/**
 * Keep a full copy of the open bib page for when there is no signal. The
 * service worker only sees full page loads, and a runner normally taps through
 * to the bib, which loads just its data. Never throws: this is a backup.
 */
export async function saveBibPage(path: string, userId: string): Promise<void> {
  try {
    if (!('serviceWorker' in navigator) || !('caches' in window)) return
    await keepPagesOf(userId)
    // Without a service worker (development) nothing could show the copy.
    await navigator.serviceWorker.ready
    const response = await fetch(path)
    // Not the login page (session ended), and not a page whose QR failed to load.
    if (!(await isCompleteBibPage(response))) return
    const cache = await caches.open(BIB_CACHE_NAME)
    await cache.put(path, response)
  } catch {
    // Offline or storage full: the last saved copy stays.
  }
}

export type SavedBib = { path: string; eventName: string }

/** The bibs this phone can open offline, for the offline page. Never throws. */
export async function listSavedBibs(): Promise<SavedBib[]> {
  try {
    if (!('caches' in window) || !(await caches.has(BIB_CACHE_NAME))) return []
    const cache = await caches.open(BIB_CACHE_NAME)
    const saved = await Promise.all(
      (await cache.keys()).map(async (request) => {
        const html = await (await cache.match(request))?.text()
        // The page's title is "<event> - <bib label> - Pelikat".
        const title = new DOMParser().parseFromString(html ?? '', 'text/html').title
        return { path: new URL(request.url).pathname, eventName: title.split(' - ').slice(0, -2).join(' - ') || 'Race bib' }
      })
    )
    return saved.sort((a, b) => a.eventName.localeCompare(b.eventName))
  } catch {
    return []
  }
}
