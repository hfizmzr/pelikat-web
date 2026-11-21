// Covers: event-type gating on the organizer event detail page (2026-11-21
// frontend-ui-fixes, migration 067 `events.event_type`):
// - EventTypeTag renders next to the title (physical amber / virtual teal);
// - the Theme tab is hidden for PHYSICAL events (no race theme) and stays for
//   virtual + NULL (pre-067 rows fall back to the physical-ish defaults);
// - the physical-only quick actions (Check-in dashboard / REPC inventory /
//   Photo management) are hidden for VIRTUAL events; shared actions remain.
//
// The page renders the REAL EventPageTabs + quick actions — only heavy
// children are stubbed, same mock surface as tests/theme/public-event-page.
import { beforeEach, describe, it, expect, vi } from 'vitest'
import { prerender } from 'react-dom/static'
import OrganizerEventDetailPage from '@/app/organizer/events/[id]/page'

const h = vi.hoisted(() => ({ tables: {} as Record<string, unknown> }))

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({
    auth: { getUser: vi.fn(async () => ({ data: { user: null } })) },
    from: (table: string) => {
      const respond = () => Promise.resolve({ data: h.tables[table] ?? null, error: null })
      const builder = {
        select: () => builder,
        eq: () => builder,
        or: () => builder,
        order: () => builder,
        in: () => builder,
        single: () => respond(),
        maybeSingle: () => respond(),
      }
      return builder
    },
  })),
}))

vi.mock('@/components/events/event-settings-panel', () => ({
  EventSettingsPanel: () => <div>SETTINGS-COMPONENT</div>,
}))
vi.mock('@/components/events/copy-public-link-button', () => ({
  CopyPublicEventLink: () => <div>COPY-LINK</div>,
}))
vi.mock('@/components/theme/theme-editor', () => ({
  ThemeEditor: () => <div>EDITOR-COMPONENT</div>,
}))
vi.mock('@/lib/runner-profiles-safe', () => ({
  getSafeRunnerProfiles: vi.fn(async () => new Map()),
}))

const detailEvent = (overrides: Record<string, unknown> = {}) => ({
  id: 'evt-1',
  name: 'JB Ultra Marathon 2027',
  description: null,
  event_date: '2027-03-01T09:00:00Z',
  location: 'Johor Bahru',
  status: 'published',
  event_type: 'physical',
  reg_open: null,
  reg_close: null,
  results_published: false,
  theme_preset_id: null,
  theme_config: null,
  slug: 'jb-ultra-marathon-2027-a1b2c3d4',
  organizer_id: 'org-1',
  race_categories: [],
  registrations: [],
  ...overrides,
})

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

const renderOrganizerPage = () =>
  toHtml(<OrganizerEventDetailPage params={Promise.resolve({ id: 'evt-1' })} />)

beforeEach(() => {
  h.tables = {}
})

describe('organizer event detail — EventTypeTag in the header', () => {
  it("event_type 'physical' → Physical tag renders next to the title", async () => {
    h.tables.events = detailEvent()
    const html = await renderOrganizerPage()
    expect(html).toContain('JB Ultra Marathon 2027')
    expect(html).toContain('Physical')
  })

  it("event_type 'virtual' → Virtual run tag renders", async () => {
    h.tables.events = detailEvent({ event_type: 'virtual' })
    const html = await renderOrganizerPage()
    expect(html).toContain('Virtual run')
  })

  it('NULL event_type → no tag, page still renders', async () => {
    h.tables.events = detailEvent({ event_type: null })
    const html = await renderOrganizerPage()
    expect(html).toContain('JB Ultra Marathon 2027')
    expect(html).not.toContain('Virtual run')
    expect(html).not.toContain('>Physical<')
  })
})

describe('organizer event detail — Theme tab gating', () => {
  it('physical event → no Theme tab, core tabs remain', async () => {
    h.tables.events = detailEvent()
    const html = await renderOrganizerPage()
    expect(html).not.toContain('Theme')
    expect(html).toContain('Overview')
    expect(html).toContain('Registrations')
    expect(html).toContain('Categories')
    expect(html).not.toContain('EDITOR-COMPONENT')
  })

  it('virtual event → Theme tab renders', async () => {
    h.tables.events = detailEvent({ event_type: 'virtual' })
    const html = await renderOrganizerPage()
    // Trigger text only — Radix prerenders inactive tab panels empty.
    expect(html).toContain('>Theme</button>')
  })

  it('NULL event_type (pre-067 row) → Theme tab keeps rendering', async () => {
    h.tables.events = detailEvent({ event_type: null })
    const html = await renderOrganizerPage()
    expect(html).toContain('>Theme</button>')
  })
})

describe('organizer event detail — physical-only quick actions gating', () => {
  it('virtual event → Check-in dashboard / REPC inventory / Photo management hidden, shared actions remain', async () => {
    h.tables.events = detailEvent({ event_type: 'virtual' })
    const html = await renderOrganizerPage()
    expect(html).not.toContain('Check-in dashboard')
    expect(html).not.toContain('REPC inventory')
    expect(html).not.toContain('Photo management')
    expect(html).toContain('Registrations and guests')
    expect(html).toContain('Leaderboard')
    expect(html).toContain('Messages to runners')
  })

  it('physical event → all six quick actions render', async () => {
    h.tables.events = detailEvent()
    const html = await renderOrganizerPage()
    expect(html).toContain('Check-in dashboard')
    expect(html).toContain('REPC inventory')
    expect(html).toContain('Photo management')
    expect(html).toContain('Registrations and guests')
    expect(html).toContain('Leaderboard')
    expect(html).toContain('Messages to runners')
  })
})
