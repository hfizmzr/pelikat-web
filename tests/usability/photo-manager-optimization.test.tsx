import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { startTransition } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { SupabaseClient } from '@supabase/supabase-js'

const h = vi.hoisted(() => ({
  push: vi.fn(),
  prefetch: vi.fn(),
  refresh: vi.fn(),
}))

vi.mock('next/navigation', () => ({
  // One object, as in Next: a new one per render would restart effects.
  useRouter: () => h,
}))

import {
  SIGNED_URL_BATCH_SIZE,
  createSignedPhotoUrlMap,
  getEventPhotoSummary,
} from '@/lib/photo-signed-urls'
import { PhotoBatchFilter } from '@/components/events/photo-batch-filter'
import { PhotoManagerNavigation } from '@/components/events/photo-manager-navigation'
import type { PhotoTab } from '@/components/events/photo-manager-shared'
import { PhotoManagerTabs } from '@/components/events/photo-manager-tabs'
import { PhotoPreviewDialog } from '@/components/events/photo-preview-dialog'
import { ReviewPhotosButton } from '@/components/events/review-photos-button'
import type { PhotoManagerPosition } from '@/lib/photo-manager'

beforeEach(() => {
  cleanup()
  h.push.mockReset()
  h.prefetch.mockReset()
  h.refresh.mockReset()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('createSignedPhotoUrlMap', () => {
  it('deduplicates storage paths and chunks createSignedUrls into batches of 50', async () => {
    const createSignedUrls = vi.fn(async (paths: string[]) => ({
      data: paths.map((path, index) => ({
        error: index === 0 ? null : null,
        path,
        signedURL: `/object/sign/race-photos/${path}`,
        signedUrl: `https://example.supabase.co/storage/v1/object/sign/race-photos/${path}?token=abc`,
      })),
      error: null,
    }))
    const supabase = {
      storage: { from: () => ({ createSignedUrls }) },
    } as unknown as SupabaseClient

    const paths = Array.from({ length: SIGNED_URL_BATCH_SIZE + 5 }, (_, i) => `org/evt/b/${i}.jpg`)
    const withDuplicates = [...paths, paths[0], paths[1], null, undefined, '   ']

    const urlMap = await createSignedPhotoUrlMap(supabase, withDuplicates, 3600)

    expect(createSignedUrls).toHaveBeenCalledTimes(2)
    expect(createSignedUrls.mock.calls[0][0]).toHaveLength(SIGNED_URL_BATCH_SIZE)
    expect(createSignedUrls.mock.calls[1][0]).toHaveLength(5)
    expect(urlMap.size).toBe(SIGNED_URL_BATCH_SIZE + 5)
    expect(urlMap.get('org/evt/b/0.jpg')).toContain('?token=abc')
  })

  it('skips per-item errors and degrades gracefully when a batch request rejects', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const createSignedUrls = vi
      .fn()
      .mockResolvedValueOnce({
        data: [
          { error: null, path: 'ok.jpg', signedURL: '/ok', signedUrl: 'https://signed/ok.jpg' },
          { error: 'Object not found', path: 'missing.jpg', signedURL: null, signedUrl: null },
        ],
        error: null,
      })
      .mockRejectedValueOnce(new Error('network timeout'))
    const supabase = {
      storage: { from: () => ({ createSignedUrls }) },
    } as unknown as SupabaseClient

    const secondBatch = Array.from({ length: SIGNED_URL_BATCH_SIZE }, (_, i) => `p/${i}.jpg`)
    const urlMap = await createSignedPhotoUrlMap(supabase, ['ok.jpg', 'missing.jpg', ...secondBatch])

    expect(urlMap.get('ok.jpg')).toBe('https://signed/ok.jpg')
    expect(urlMap.has('missing.jpg')).toBe(false)
    expect(urlMap.size).toBe(1)
  })
})

describe('getEventPhotoSummary', () => {
  it('uses get_event_photo_summary RPC when available and derives gallery/rejected counts', async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: {
        photos: 90,
        total: 120,
        auto: 80,
        review: 15,
        confirmed: 20,
        discarded: 5,
        batches: [{ id: 'batch-1', count: 120, created_at: '2026-11-10T00:00:00Z' }],
      },
      error: null,
    })
    const from = vi.fn()
    const supabase = { rpc, from } as unknown as SupabaseClient

    const summary = await getEventPhotoSummary(supabase, 'evt-1', null)

    expect(rpc).toHaveBeenCalledWith('get_event_photo_summary', {
      p_event_id: 'evt-1',
      p_batch_id: null,
    })
    expect(from).not.toHaveBeenCalled()
    expect(summary.error).toBeNull()
    expect(summary.stats).toEqual({
      photos: 90,
      total: 120,
      auto: 80,
      review: 15,
      confirmed: 20,
      discarded: 5,
    })
    expect(summary.galleryCount).toBe(100)
    expect(summary.rejectedCount).toBe(5)
    expect(summary.batches).toEqual([
      { id: 'batch-1', count: 120, createdAt: '2026-11-10T00:00:00Z' },
    ])
  })

  it('falls back to bounded count/batch queries when RPC is missing (PGRST202)', async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: null,
      error: { code: 'PGRST202', message: 'Could not find the function public.get_event_photo_summary' },
    })

    let queryIndex = 0
    const responses = [
      {
        data: [
          { batch_id: 'b1', created_at: '2026-11-10T02:00:00Z' },
          { batch_id: 'b1', created_at: '2026-11-10T01:00:00Z' },
        ],
        error: null,
      },
      { count: 10, error: null },
      { count: 4, error: null },
      { count: 3, error: null },
      { count: 2, error: null },
      { count: 1, error: null },
    ]
    const makeBuilder = () => {
      const response = responses[queryIndex++]
      const b = {
        select: () => b,
        eq: () => b,
        not: () => b,
        order: () => b,
        limit: () => b,
        then: (resolve: (v: unknown) => void) => Promise.resolve(response).then(resolve),
      }
      return b
    }

    const supabase = {
      rpc,
      from: vi.fn(() => makeBuilder()),
    } as unknown as SupabaseClient

    const summary = await getEventPhotoSummary(supabase, 'evt-1', 'b1')

    expect(summary.error).toBeNull()
    expect(summary.stats).toEqual({ photos: 10, total: 10, auto: 4, review: 3, confirmed: 2, discarded: 1 })
    expect(summary.galleryCount).toBe(6)
    expect(summary.rejectedCount).toBe(1)
    expect(summary.batches).toEqual([
      { id: 'b1', count: 2, createdAt: '2026-11-10T02:00:00Z' },
    ])
  })
})

const manager = (position: Partial<PhotoManagerPosition> = {}, activeTab: PhotoTab = 'review') => (
  <PhotoManagerNavigation
    activeTab={activeTab}
    position={{ eventId: 'evt-1', reviewPage: 1, galleryPage: 1, rejectedPage: 1, batchId: null, ...position }}
  >
    <PhotoBatchFilter batches={[{ id: 'b1', label: 'Batch 1', count: 2 }]} />
    <PhotoManagerTabs reviewCount={4} galleryCount={8} rejectedCount={0}>
      <div>Active panel</div>
    </PhotoManagerTabs>
  </PhotoManagerNavigation>
)

describe('PhotoManagerTabs', () => {
  it('navigates via URL searchParams when switching tabs while preserving batchId and pages', () => {
    render(
      manager({ reviewPage: 2, galleryPage: 3, batchId: 'batch-9' })
    )

    const galleryTab = screen.getByRole('tab', { name: /Photo gallery/i })
    fireEvent.mouseDown(galleryTab)
    fireEvent.click(galleryTab)

    expect(h.push).toHaveBeenCalledWith(
      '/organizer/events/evt-1/photos?tab=gallery&batchId=batch-9&reviewPage=2&galleryPage=3',
      { scroll: false }
    )
  })

  it('loads the other tabs ahead in full, and again once their photos change', () => {
    const { unmount } = render(manager())
    const loaded = () => h.prefetch.mock.calls.map(([href, options]) => `${href.split('?')[1]} ${options.kind}`)
    expect(loaded()).toEqual(['tab=gallery full', 'tab=rejected full'])
    act(() => h.prefetch.mock.calls[0][1].onInvalidate())
    expect(loaded()).toHaveLength(3)
    unmount()
    h.prefetch.mock.calls[2][1].onInvalidate()
    expect(loaded()).toHaveLength(3)
  })

  it('shows the tapped tab right away while its photos load', async () => {
    let arrive = () => {}
    h.push.mockImplementation(() => startTransition(async () => new Promise<void>((done) => { arrive = done })))
    render(manager())
    await act(async () => { fireEvent.mouseDown(screen.getByRole('tab', { name: /Photo gallery/ })) })
    expect(screen.getByRole('tab', { name: /Photo gallery/ })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('status', { name: 'Loading photos' })).toBeInTheDocument()
    expect(screen.queryByText('Active panel')).toBeNull()
    await act(async () => arrive())
  })

  it('gets newer photos after a switch, unless they were loaded moments ago', () => {
    vi.useFakeTimers()
    try {
      const { rerender } = render(manager())
      const open = (name: RegExp, tab: PhotoTab) => {
        fireEvent.mouseDown(screen.getByRole('tab', { name }))
        rerender(manager({}, tab))
      }
      open(/Photo gallery/, 'gallery')
      expect(h.refresh).not.toHaveBeenCalled()
      vi.advanceTimersByTime(11_000)
      open(/Rejected/, 'rejected')
      expect(h.refresh).toHaveBeenCalledTimes(1)
      open(/Review queue/, 'review')
      expect(h.refresh).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps a batch that is still loading when a tab is tapped, and the other way round', async () => {
    // jsdom has none, and the open batch list calls it.
    Element.prototype.scrollIntoView ??= () => {}
    const arrive: (() => void)[] = []
    h.push.mockImplementation(() => startTransition(async () => new Promise<void>((done) => { arrive.push(done) })))
    const pickBatch = async () => {
      await act(async () => { fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Enter' }) })
      await act(async () => { fireEvent.keyDown(screen.getByRole('option', { name: /Batch 1/ }), { key: 'Enter' }) })
    }
    const tapGallery = () =>
      act(async () => { fireEvent.mouseDown(screen.getByRole('tab', { name: /Photo gallery/, hidden: true })) })

    const { unmount } = render(manager({ reviewPage: 3 }))
    await pickBatch()
    expect(h.push).toHaveBeenLastCalledWith('?batchId=b1', { scroll: false })
    await tapGallery()
    expect(h.push).toHaveBeenLastCalledWith('/organizer/events/evt-1/photos?tab=gallery&batchId=b1', { scroll: false })
    await act(async () => arrive.forEach((done) => done()))
    unmount()

    render(manager())
    await tapGallery()
    await pickBatch()
    expect(h.push).toHaveBeenLastCalledWith('?tab=gallery&batchId=b1', { scroll: false })
    await act(async () => arrive.forEach((done) => done()))
  })
})

describe('ReviewPhotosButton', () => {
  it('scrolls on every tap while the review queue is open, and is a plain link otherwise', () => {
    const scroll = vi.fn()
    const button = (isOpen: boolean) => (
      <>
        <ReviewPhotosButton isOpen={isOpen} href="/photos?tab=review#photos">Review 4 bibs</ReviewPhotosButton>
        <section id="photos" ref={(node) => { if (node) node.scrollIntoView = scroll }} />
      </>
    )
    const { rerender } = render(button(true))
    const link = screen.getByRole('link', { name: 'Review 4 bibs' })
    expect(fireEvent.click(link)).toBe(false)
    expect(fireEvent.click(link)).toBe(false)
    expect(scroll).toHaveBeenCalledTimes(2)
    rerender(button(false))
    link.addEventListener('click', (event) => event.preventDefault())
    fireEvent.click(link)
    expect(scroll).toHaveBeenCalledTimes(2)
  })
})

describe('PhotoPreviewDialog', () => {
  it('shows a small resized thumbnail of a watermarked copy', () => {
    const signedUrl = 'https://example.supabase.co/storage/v1/object/sign/race-photos-watermarked/e/a.jpg?token=xyz'
    render(<PhotoPreviewDialog src={signedUrl} alt="Runner bib 102" sizes="240px" thumbnailClassName="relative" />)
    expect(screen.getByAltText('Runner bib 102').getAttribute('src')).toContain('/_next/image?url=')
  })

  it('renders ephemeral signed URLs directly with unoptimized (no /_next/image proxy)', () => {
    const signedUrl = 'https://example.supabase.co/storage/v1/object/sign/race-photos/a.jpg?token=xyz'
    render(
      <PhotoPreviewDialog
        src={signedUrl}
        alt="Runner bib 101"
        sizes="(max-width: 768px) 50vw, 16vw"
        thumbnailClassName="relative aspect-square"
      />
    )

    const img = screen.getByAltText('Runner bib 101') as HTMLImageElement
    expect(img.getAttribute('src')).toBe(signedUrl)
    expect(img.getAttribute('src')).not.toContain('/_next/image')
  })
})
