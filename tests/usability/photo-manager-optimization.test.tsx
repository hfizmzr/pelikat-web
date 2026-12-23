import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { SupabaseClient } from '@supabase/supabase-js'

const h = vi.hoisted(() => ({
  push: vi.fn(),
}))

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: h.push, refresh: vi.fn(), back: vi.fn() }),
}))

import {
  SIGNED_URL_BATCH_SIZE,
  createSignedPhotoUrlMap,
  getEventPhotoSummary,
} from '@/lib/photo-signed-urls'
import { PhotoManagerTabs } from '@/components/events/photo-manager-tabs'
import { PhotoPreviewDialog } from '@/components/events/photo-preview-dialog'

beforeEach(() => {
  cleanup()
  h.push.mockReset()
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
    expect(summary.stats).toEqual({ total: 10, auto: 4, review: 3, confirmed: 2, discarded: 1 })
    expect(summary.galleryCount).toBe(6)
    expect(summary.rejectedCount).toBe(1)
    expect(summary.batches).toEqual([
      { id: 'b1', count: 2, createdAt: '2026-11-10T02:00:00Z' },
    ])
  })
})

describe('PhotoManagerTabs', () => {
  it('navigates via URL searchParams when switching tabs while preserving batchId and pages', () => {
    render(
      <PhotoManagerTabs
        eventId="evt-1"
        activeTab="review"
        reviewPage={2}
        galleryPage={3}
        rejectedPage={1}
        batchId="batch-9"
        reviewCount={12}
        galleryCount={40}
        rejectedCount={3}
      >
        <div>Active panel</div>
      </PhotoManagerTabs>
    )

    const galleryTab = screen.getByRole('tab', { name: /Photo gallery/i })
    fireEvent.mouseDown(galleryTab)
    fireEvent.click(galleryTab)

    expect(h.push).toHaveBeenCalledWith(
      '/organizer/events/evt-1/photos?tab=gallery&batchId=batch-9&reviewPage=2&galleryPage=3',
      { scroll: false }
    )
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
