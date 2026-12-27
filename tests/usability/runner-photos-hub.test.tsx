import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mockPush = vi.hoisted(() => vi.fn())
const h = vi.hoisted(() => ({
  registrations: [] as unknown[],
  rpcs: {} as Record<string, { data: unknown; error: unknown }>,
  pathname: '/runner/photos',
  profile: { id: 'rp-1', full_name: 'Wani Aziz' } as { id: string; full_name: string } | null,
  profileError: null as { message: string } | null,
  registrationsError: null as { message: string } | null,
  registrationsQueried: 0,
}))

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush }),
  usePathname: () => h.pathname,
  useSearchParams: () => new URLSearchParams(),
}))

vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({
    auth: {
      getUser: async () => ({
        data: { user: { id: 'user-1', user_metadata: { role: 'runner' } } },
      }),
    },
  }),
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: 'user-1' } } }) },
    from: (table: string) => {
      const b = {
        select: () => b,
        eq: () => b,
        is: () => b,
        single: async () =>
          table === 'runner_profiles'
            ? { data: h.profile, error: null }
            : { data: null, error: null },
        maybeSingle: async () =>
          table === 'runner_profiles'
            ? { data: h.profile, error: h.profileError }
            : { data: null, error: null },
        then: (resolve: (v: unknown) => unknown) => {
          if (table === 'registrations') {
            h.registrationsQueried += 1
            return Promise.resolve({ data: h.registrations, error: h.registrationsError }).then(resolve)
          }
          if (table === 'run_logs') {
            return Promise.resolve({ data: [], error: null }).then(resolve)
          }
          return Promise.resolve({ data: null, error: null, count: 0 }).then(resolve)
        },
      }
      return b
    },
    rpc: async (_name: string, args: { p_event_id: string }) =>
      h.rpcs[args.p_event_id] ?? { data: { photos: [], pricing: {}, bundles: [], credits: [], all_packs: [] }, error: null },
  }),
}))

vi.mock('@/lib/photo-signed-urls', () => ({
  WATERMARKED_PHOTOS_BUCKET: 'event-photos-watermarked',
  createSignedPhotoUrlMap: async (_supabase: unknown, paths: (string | null)[]) => {
    const map = new Map<string, string>()
    for (const p of paths) {
      if (p) map.set(p, `https://signed.example/${p}`)
    }
    return map
  },
}))

vi.mock('@/components/events/runner-photo-gallery', () => ({
  RunnerPhotoGallery: ({
    eventId,
    bibNumber,
    data,
    scopeViewerToEvent,
  }: {
    eventId: string
    bibNumber: string | null
    data: { photos: { photo_id: string; url: string | null }[] }
    scopeViewerToEvent?: boolean
  }) => (
    <div
      data-testid={`gallery-${eventId}`}
      data-bib={bibNumber ?? ''}
      data-scoped={scopeViewerToEvent ? 'true' : 'false'}
    >
      {data.photos.length} photo(s)
    </div>
  ),
}))

vi.mock('@/components/notifications/notification-bell', () => ({
  NotificationBell: () => null,
}))

vi.mock('@/components/pwa/keep-own-pages', () => ({
  KeepOwnPages: () => null,
}))

vi.mock('@/components/ui/sonner', () => ({
  Toaster: () => null,
}))

import RunnerLayout from '@/app/runner/layout'
import RunnerDashboard from '@/app/runner/page'
import RunnerPhotosPage from '@/app/runner/photos/page'
import { PhotosEventFilter } from '@/components/runner/photos-event-filter'

const EVT_1 = '11111111-1111-1111-1111-111111111111'
const EVT_2 = '22222222-2222-2222-2222-222222222222'
const EVT_V = '33333333-3333-3333-3333-333333333333'
const EVT_UNPAID = '44444444-4444-4444-4444-444444444444'

function samplePhoto(id: string) {
  return {
    photo_id: id,
    tag_id: `tag-${id}`,
    bib_number: 'A-101',
    confidence: 0.99,
    owner_type: 'organizer',
    owner_name: 'Pelikat',
    contact_url: null,
    contact_note: null,
    unlocked: false,
    watermarked_path: `events/${id}.jpg`,
  }
}

describe('Runner Photos Hub & Navigation (FR-56 / UC13)', () => {
  beforeEach(() => {
    mockPush.mockReset()
    h.registrations = []
    h.rpcs = {}
    h.pathname = '/runner/photos'
    h.profile = { id: 'rp-1', full_name: 'Wani Aziz' }
    h.profileError = null
    h.registrationsError = null
    h.registrationsQueried = 0
  })

  afterEach(() => {
    cleanup()
  })

  it('replaces Badges with Photos in the runner bottom nav', () => {
    render(
      <RunnerLayout>
        <div>Page body</div>
      </RunnerLayout>,
    )
    const nav = screen.getByRole('navigation')
    const photosLink = within(nav).getByRole('link', { name: 'Photos' })
    expect(photosLink).toHaveAttribute('href', '/runner/photos')
    expect(within(nav).queryByRole('link', { name: 'Badges' })).not.toBeInTheDocument()
  })

  it('adds a Badges shortcut on the runner home page', async () => {
    render(await RunnerDashboard())
    const shortcuts = screen.getByRole('navigation', { name: 'Shortcuts' })
    const badgesLink = within(shortcuts).getByRole('link', { name: 'Badges' })
    expect(badgesLink).toHaveAttribute('href', '/runner/badges')
  })

  it('renders PhotosEventFilter with shadcn Select trigger (no native <select>)', () => {
    const { container } = render(
      <PhotosEventFilter
        events={[
          { id: EVT_1, name: 'KL City Run', event_date: '2026-11-10' },
          { id: EVT_2, name: 'Penang Bridge Run', event_date: '2026-10-01' },
        ]}
        selectedEventId="all"
      />,
    )
    expect(container.querySelector('select')).toBeNull()
    const trigger = screen.getByRole('combobox', { name: 'Filter photos by event' })
    expect(trigger).toHaveTextContent('All events')
  })

  it('shows empty state linking to Explore when no physical events are registered', async () => {
    h.registrations = [
      {
        bib_number: null,
        payment_status: 'paid',
        events: { id: EVT_V, name: 'Virtual 50K', event_date: '2026-12-01', event_type: 'virtual' },
      },
      {
        bib_number: null,
        payment_status: 'pending',
        events: { id: EVT_UNPAID, name: 'Unpaid Run', event_date: '2026-11-20', event_type: 'physical' },
      },
    ]

    render(await RunnerPhotosPage({ searchParams: Promise.resolve({}) }))
    expect(screen.getByText('No physical events yet')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Explore events' })).toHaveAttribute('href', '/runner/events')
  })

  it('shows "No photos found yet" in All events view when registered events have no photos', async () => {
    h.registrations = [
      {
        bib_number: 'A-101',
        payment_status: 'paid',
        events: { id: EVT_1, name: 'KL City Run', event_date: '2026-11-10', event_type: 'physical' },
      },
    ]

    render(await RunnerPhotosPage({ searchParams: Promise.resolve({}) }))
    expect(screen.getByRole('heading', { name: 'Find My Photos' })).toBeInTheDocument()
    expect(screen.getByText('No photos found yet')).toBeInTheDocument()
  })

  it('renders only events with photos in All events view, with event headings', async () => {
    h.registrations = [
      {
        bib_number: 'A-101',
        payment_status: 'paid',
        events: { id: EVT_1, name: 'KL City Run', event_date: '2026-11-10', event_type: 'physical' },
      },
      {
        bib_number: 'B-202',
        payment_status: 'waived',
        events: { id: EVT_2, name: 'Penang Bridge Run', event_date: '2026-10-01', event_type: 'physical' },
      },
    ]
    h.rpcs[EVT_1] = {
      data: {
        photos: [samplePhoto('p1'), samplePhoto('p2')],
        pricing: {},
        bundles: [],
        credits: [],
        all_packs: [],
      },
      error: null,
    }

    render(await RunnerPhotosPage({ searchParams: Promise.resolve({}) }))
    expect(screen.getByRole('heading', { name: 'KL City Run' })).toBeInTheDocument()
    const gallery = screen.getByTestId(`gallery-${EVT_1}`)
    expect(gallery).toHaveTextContent('2 photo(s)')
    expect(gallery).toHaveAttribute('data-scoped', 'true')
    expect(screen.queryByRole('heading', { name: 'Penang Bridge Run' })).not.toBeInTheDocument()
    expect(screen.queryByTestId(`gallery-${EVT_2}`)).not.toBeInTheDocument()
  })

  it('returns empty state without querying registrations when profile row is missing', async () => {
    h.profile = null
    render(await RunnerPhotosPage({ searchParams: Promise.resolve({}) }))
    expect(screen.getByText('No physical events yet')).toBeInTheDocument()
    expect(h.registrationsQueried).toBe(0)
  })

  it('shows a load error instead of empty state when the profile query fails', async () => {
    h.profile = null
    h.profileError = { message: 'db down' }
    render(await RunnerPhotosPage({ searchParams: Promise.resolve({}) }))
    expect(screen.getByRole('alert')).toHaveTextContent('Could not load your photos. Please try again.')
    expect(screen.queryByText('No physical events yet')).not.toBeInTheDocument()
    expect(h.registrationsQueried).toBe(0)
  })

  it('shows a load error instead of empty state when the registrations query fails', async () => {
    h.registrations = []
    h.registrationsError = { message: 'timeout' }
    render(await RunnerPhotosPage({ searchParams: Promise.resolve({}) }))
    expect(screen.getByRole('alert')).toHaveTextContent('Could not load your photos. Please try again.')
    expect(screen.queryByText('No physical events yet')).not.toBeInTheDocument()
  })

  it('renders single-event gallery when ?event=<uuid> is selected', async () => {
    h.registrations = [
      {
        bib_number: 'A-101',
        payment_status: 'paid',
        events: { id: EVT_1, name: 'KL City Run', event_date: '2026-11-10', event_type: 'physical' },
      },
      {
        bib_number: 'B-202',
        payment_status: 'paid',
        events: { id: EVT_2, name: 'Penang Bridge Run', event_date: '2026-10-01', event_type: 'physical' },
      },
    ]
    h.rpcs[EVT_2] = {
      data: {
        photos: [samplePhoto('p9')],
        pricing: {},
        bundles: [],
        credits: [],
        all_packs: [],
      },
      error: null,
    }

    render(await RunnerPhotosPage({ searchParams: Promise.resolve({ event: EVT_2 }) }))
    expect(screen.getByTestId(`gallery-${EVT_2}`)).toHaveTextContent('1 photo(s)')
    expect(screen.queryByTestId(`gallery-${EVT_1}`)).not.toBeInTheDocument()
  })

  it('shows "No photos found yet" in single-event view when that event has no photos', async () => {
    h.registrations = [
      {
        bib_number: 'A-101',
        payment_status: 'paid',
        events: { id: EVT_1, name: 'KL City Run', event_date: '2026-11-10', event_type: 'physical' },
      },
    ]

    render(await RunnerPhotosPage({ searchParams: Promise.resolve({ event: EVT_1 }) }))
    expect(screen.getByText('No photos found yet')).toBeInTheDocument()
  })
})
