// Covers: FR-55–FR-56 (UC13 personal bib-matched gallery + event filter) — runner gallery

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { prerender } from 'react-dom/static'

/**
 * Runner gallery (FR-55/FR-56, Track 5 FR-76–79): photos are bib-matched by
 * runner_event_gallery (this event, this runner, auto/confirmed tags, ready
 * watermarks only), and every photo is the watermarked copy behind a 1-hour
 * signed URL from race-photos-watermarked — never the clean original.
 */

const h = vi.hoisted(() => ({
  tables: {} as Record<string, unknown>,
  queries: [] as { table: string; eqs: unknown[][] }[],
  rpcCalls: [] as { name: string; args: unknown }[],
  gallery: null as Record<string, unknown> | null,
  signed: [] as { bucket: string; paths: string[]; expires: number }[],
  signedError: null as string | null,
}))

// The gallery renders client components whose 'use server' action modules
// import server-only libs. Neutralize the guard for the test graph.
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => {
    const makeBuilder = (table: string) => {
      const q = { table, eqs: [] as unknown[][] }
      const b = {
        select: () => b,
        eq: (col: unknown, val: unknown) => { q.eqs.push([col, val]); return b },
        single: async () => { h.queries.push(q); return { data: h.tables[table] ?? null, error: null } },
      }
      return b
    }

    return {
      auth: { getUser: async () => ({ data: { user: { id: 'user-1' } } }) },
      from: (table: string) => makeBuilder(table),
      rpc: async (name: string, args: unknown) => {
        h.rpcCalls.push({ name, args })
        return { data: h.gallery, error: null }
      },
      storage: {
        from: (bucket: string) => ({
          createSignedUrls: async (paths: string[], expires: number) => {
            h.signed.push({ bucket, paths, expires })
            if (h.signedError) return { data: null, error: { message: h.signedError } }
            return {
              data: paths.map((path) => ({ path, signedUrl: `https://signed/${path}?exp=${expires}`, error: null })),
              error: null,
            }
          },
        }),
      },
    }
  }),
}))

vi.mock('next/navigation', () => ({
  notFound: vi.fn(() => {
    throw new Error('NEXT_NOT_FOUND')
  }),
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), back: vi.fn() }),
}))

import RunnerGalleryPage from '@/app/runner/events/[id]/gallery/page'

async function toHtml(node: React.ReactElement): Promise<string> {
  const { prelude } = await prerender(node)
  let html = ''
  const reader = prelude.getReader()
  const decoder = new TextDecoder()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    html += decoder.decode(value, { stream: true })
  }
  return html + decoder.decode()
}

const photo = (over: Record<string, unknown> = {}) => ({
  photo_id: '11111111-1111-4111-8111-111111111111',
  tag_id: 'tag-1',
  bib_number: 'A001',
  confidence: 0.97,
  watermarked_path: 'evt-1/p1.jpg',
  owner_type: 'organizer',
  owner_name: 'Larian KL',
  contact_url: null,
  contact_note: null,
  unlocked: false,
  width: 2048,
  height: 1365,
  created_at: '2026-12-01T00:00:00Z',
  ...over,
})

beforeEach(() => {
  h.tables = {
    runner_profiles: { id: 'rp-1', full_name: 'Abu Runner' },
    events: { id: 'evt-1', name: 'KL Run' },
    registrations: { bib_number: 'A001' },
  }
  h.gallery = {
    photos: [
      photo(),
      photo({ photo_id: '22222222-2222-4222-8222-222222222222', tag_id: 'tag-2', watermarked_path: 'evt-1/p2.jpg',
        unlocked: true, confidence: null }),
      photo({ photo_id: '33333333-3333-4333-8333-333333333333', tag_id: 'tag-3', watermarked_path: 'evt-1/p3.jpg',
        owner_type: 'third_party', owner_name: 'Snap Studio', contact_url: 'https://wa.me/60123', confidence: null }),
    ],
    pricing: { organizer: 5 },
    bundles: [{ id: 'b5', seller: 'organizer', name: '5-pack', photo_count: 5, price: 20 }],
    credits: [],
    all_packs: [],
    pending_purchase: null,
  }
  h.queries = []
  h.rpcCalls = []
  h.signed = []
  h.signedError = null
})

const renderGallery = (purchase?: string) =>
  toHtml(
    <RunnerGalleryPage
      params={Promise.resolve({ id: 'evt-1' })}
      searchParams={Promise.resolve(purchase ? { purchase } : {})}
    />
  )

describe('RunnerGalleryPage (FR-55/FR-56, Track 5)', () => {
  it('lists the watermarked copies with owner, confidence, BIB badge and HD state', async () => {
    const html = (await renderGallery()).replace(/<!-- -->/g, '')

    expect(html).toContain('BIB A001 · 3 photos')
    expect(html).toContain('97%')
    expect(html).toContain('Larian KL')
    expect(html).toContain('Snap Studio')
    expect(html).toContain('Unlock HD')
    expect(html).toContain('Original from Snap Studio')
    // No link of its own: nothing to visit outside Pelikat.
    expect(html).not.toContain('Visit ')
    expect(html).toContain('href="/api/photos/22222222-2222-4222-8222-222222222222/hd"')
    expect(html).toContain('HD · Organizer photos:')
    expect(html).toContain('RM 5.00 each · 5 for RM 20.00')
    // One batched signing call, watermarked bucket only, 1 hour.
    expect(h.signed).toEqual([
      { bucket: 'race-photos-watermarked', paths: ['evt-1/p1.jpg', 'evt-1/p2.jpg', 'evt-1/p3.jpg'], expires: 3600 },
    ])
    expect(html).toContain(encodeURIComponent('https://signed/evt-1/p1.jpg?exp=3600'))
  })

  it('links to the organizer only on organizer photos that have a link (migration 104)', async () => {
    h.gallery.photos = [
      photo({ contact_url: 'https://larian.example' }),
      photo({ photo_id: '22222222-2222-4222-8222-222222222222', owner_type: 'pelikat', owner_name: 'Pelikat' }),
    ]
    const html = (await renderGallery()).replace(/<!-- -->/g, '')
    expect(html.match(/Visit /g)).toHaveLength(1)
    expect(html).toContain('Visit Larian KL')
    expect(html).toMatch(/<a href="https:\/\/larian\.example" target="_blank" rel="noopener noreferrer"/)
    expect(html).toContain('(opens in a new tab)')
  })

  it('reads photos through runner_event_gallery and scopes the registration to this runner (FR-56)', async () => {
    await renderGallery()
    expect(h.rpcCalls).toEqual([{ name: 'runner_event_gallery', args: { p_event_id: 'evt-1' } }])
    expect(h.queries.some((q) => q.table === 'photo_tags')).toBe(false)
    const registrationQuery = h.queries.find((q) => q.table === 'registrations')
    expect(registrationQuery?.eqs).toEqual([['event_id', 'evt-1'], ['runner_id', 'rp-1']])
  })

  it('photos whose signed URL fails render the fallback card, not a broken image', async () => {
    h.signedError = 'storage offline'
    const html = await renderGallery()
    expect(html).not.toContain('https://signed/')
    expect(html).toContain('lucide-image-off')
  })

  it('confirms the payment when HitPay sends the runner back', async () => {
    const html = await renderGallery('44444444-4444-4444-8444-444444444444')
    expect(html).toContain('Confirming your payment')
  })

  it('shows the empty state while AI processing has not matched any photos yet', async () => {
    h.gallery = { photos: [], pricing: {}, bundles: [], credits: [], all_packs: [], pending_purchase: null }
    const html = await renderGallery()
    expect(html).toContain('No photos found yet')
  })

  it('hidden event or no registration for this runner → notFound', async () => {
    h.tables.registrations = null
    await expect(renderGallery()).rejects.toThrow('NEXT_NOT_FOUND')
  })
})
