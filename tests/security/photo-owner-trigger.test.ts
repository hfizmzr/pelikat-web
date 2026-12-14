// @vitest-environment node
// Covers: Track 5 (migration 100) FR-77 — who may queue photos for an event
// and with which owner. Organizers: their own events, organizer or third
// party. Admins: any event, filed under the event's organizer, Pelikat by
// default. The database re-checks both (photo_normalize_owner).

import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  user: null as Record<string, unknown> | null,
  event: null as Record<string, unknown> | null,
  django: [] as { endpoint: string; body: Record<string, unknown> }[],
}))

vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/auth/requireUser', () => ({
  requireAuth: async () => ({
    user: h.user,
    supabase: {
      from: () => {
        const b: Record<string, unknown> = {
          select: () => b,
          eq: () => b,
          maybeSingle: async () => ({ data: h.event, error: null }),
        }
        return b
      },
    },
  }),
}))
vi.mock('@/lib/django', () => ({
  DjangoApiError: class extends Error {},
  fetchDjangoApi: vi.fn(async (endpoint: string, init: RequestInit) => {
    h.django.push({ endpoint, body: JSON.parse(init.body as string) })
    return { id: 'batch' }
  }),
}))

const { triggerPhotoProcessing, triggerPhotoProcessingForPrefix } = await import('@/components/events/actions')

const EVENT = '22222222-2222-4222-8222-222222222222'
const BATCH = '55555555-5555-4555-8555-555555555555'
const organizer = { id: 'org-user', app_metadata: { role: 'organizer', organizer_id: 'org-1' } }
const admin = { id: 'admin-user', app_metadata: { role: 'admin' } }

beforeEach(() => {
  h.user = organizer
  h.event = { id: EVENT, organizer_id: 'org-1' }
  h.django = []
})

describe('triggerPhotoProcessing owner rules', () => {
  const paths = (uid: string) => [`${uid}/${EVENT}/${BATCH}/0-a.jpg`]

  it('defaults organizer uploads to the organizer', async () => {
    await triggerPhotoProcessing(EVENT, paths('org-user'), BATCH)
    expect(h.django[0]).toMatchObject({
      endpoint: '/ai/photos/process',
      body: { organizer_id: 'org-1', created_by: 'org-user', owner: { type: 'organizer' } },
    })
  })

  it('sends a validated third-party owner', async () => {
    await triggerPhotoProcessing(EVENT, paths('org-user'), BATCH, {
      type: 'third_party',
      name: ' Snap ',
      contactUrl: 'https://wa.me/6012',
    })
    expect(h.django[0].body.owner).toEqual({ type: 'third_party', name: 'Snap', contact_url: 'https://wa.me/6012' })
  })

  it('refuses Pelikat ownership from an organizer and bad third-party details', async () => {
    await expect(triggerPhotoProcessing(EVENT, paths('org-user'), BATCH, { type: 'pelikat' })).rejects.toThrow(
      /Only Pelikat admins/
    )
    await expect(
      triggerPhotoProcessing(EVENT, paths('org-user'), BATCH, { type: 'third_party', name: 'Snap' })
    ).rejects.toThrow(/contact/)
    expect(h.django).toHaveLength(0)
  })

  it("refuses another organizer's event", async () => {
    h.event = { id: EVENT, organizer_id: 'org-2' }
    await expect(triggerPhotoProcessing(EVENT, paths('org-user'), BATCH)).rejects.toThrow(/your own events/)
  })

  it('lets an admin queue Pelikat photos for any event under its organizer', async () => {
    h.user = admin
    h.event = { id: EVENT, organizer_id: 'org-2' }
    await triggerPhotoProcessing(EVENT, paths('admin-user'), BATCH)
    expect(h.django[0].body).toMatchObject({
      organizer_id: 'org-2',
      created_by: 'admin-user',
      owner: { type: 'pelikat' },
      storage_paths: paths('admin-user'),
    })
  })

  it("keeps admins inside their own upload folder", async () => {
    h.user = admin
    await expect(triggerPhotoProcessing(EVENT, paths('org-user'), BATCH)).rejects.toThrow(/uploaded to this event/)
  })

  it('refuses runners', async () => {
    h.user = { id: 'runner', app_metadata: {} }
    await expect(triggerPhotoProcessing(EVENT, paths('runner'), BATCH)).rejects.toThrow(/Only organizers/)
  })

  it('passes the owner on a prefix reprocess too', async () => {
    h.user = admin
    await triggerPhotoProcessingForPrefix(EVENT, `admin-user/${EVENT}`, BATCH, {
      type: 'third_party',
      name: 'Snap',
      contactNote: 'DM us',
    })
    expect(h.django[0]).toMatchObject({
      endpoint: '/ai/photos/process-prefix',
      body: { organizer_id: 'org-1', owner: { type: 'third_party', name: 'Snap', contact_note: 'DM us' } },
    })
  })
})
