// Covers: NFR01 organizer photo page speed — stable thumbnail links

import { expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createPhotoDisplayMap } from '@/lib/photo-signed-urls'

const rows = [
  { storage_path: 'a.jpg', owner_type: 'organizer', owner_name: 'Org', watermark_status: 'ready', watermarked_path: 'wm/a.jpg', original_path: 'a.jpg' },
  { storage_path: 'b.jpg', owner_type: 'organizer', owner_name: 'Org', watermark_status: 'pending', watermarked_path: null, original_path: 'b.jpg' },
]

it('reuses links of watermarked copies, and signs originals for every caller', async () => {
  vi.useFakeTimers()
  let n = 0
  const signed: string[] = []
  const lifetimes: Record<string, number> = {}
  const chain = { select: () => chain, eq: () => chain, in: async () => ({ data: rows, error: null }) }
  const supabase = {
    from: () => chain,
    storage: {
      from: (bucket: string) => ({
        createSignedUrls: async (paths: string[], seconds: number) => {
          lifetimes[bucket] = seconds
          signed.push(bucket)
          return { data: paths.map((path) => ({ path, signedUrl: `${path}?token=${++n}`, error: null })), error: null }
        },
      }),
    },
  } as unknown as SupabaseClient
  const load = () => createPhotoDisplayMap(supabase, 'e1', ['a.jpg', 'b.jpg'], 3600)

  const first = await load()
  const second = await load()
  expect(second.get('a.jpg')?.url).toBe(first.get('a.jpg')?.url)
  expect(second.get('b.jpg')?.url).not.toBe(first.get('b.jpg')?.url)
  expect(signed.filter((bucket) => bucket === 'race-photos-watermarked')).toHaveLength(1)

  // Signed for two hours and handed out for one, so a page always gets a full hour.
  expect(lifetimes).toEqual({ 'race-photos-watermarked': 7200, 'race-photos': 3600 })
  vi.advanceTimersByTime(59 * 60_000)
  expect((await load()).get('a.jpg')?.url).toBe(first.get('a.jpg')?.url)
  vi.advanceTimersByTime(2 * 60_000)
  const later = await load()
  expect(later.get('a.jpg')?.url).not.toBe(first.get('a.jpg')?.url)
  vi.useRealTimers()
})
