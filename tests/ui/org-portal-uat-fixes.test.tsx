import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react'
import { prerender } from 'react-dom/static'

const h = vi.hoisted(() => ({
  pathname: '/organizer',
  tables: {} as Record<string, unknown>,
  singleTables: {} as Record<string, unknown>,
  rpcMock: vi.fn(),
  clientGetUser: vi.fn(),
  clientMaybeSingle: vi.fn(),
  analyticsChartsProps: null as unknown,
}))

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn() }),
  usePathname: () => h.pathname,
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({
    auth: {
      getUser: vi.fn(async () => ({
        data: { user: { id: 'user-org-1', app_metadata: { organizer_id: 'org-1' } } },
      })),
    },
    rpc: h.rpcMock,
    from: (table: string) => {
      const resolveList = () => Promise.resolve({ data: h.tables[table] ?? [], error: null })
      const resolveSingle = () =>
        Promise.resolve({ data: h.singleTables[table] ?? null, error: null })
      const builder = {
        select: () => builder,
        eq: () => builder,
        neq: () => builder,
        in: () => builder,
        order: () => builder,
        range: () => builder,
        or: () => builder,
        limit: () => builder,
        single: () => resolveSingle(),
        maybeSingle: () => resolveSingle(),
        then: (res: (v: unknown) => void, rej: (v: unknown) => void) =>
          resolveList().then(res, rej),
      }
      return builder
    },
  })),
}))

vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({
    auth: {
      getUser: h.clientGetUser,
      signOut: vi.fn(async () => ({})),
    },
    from: (table: string) => {
      const builder = {
        select: () => builder,
        eq: () => builder,
        maybeSingle: () => h.clientMaybeSingle(table),
      }
      return builder
    },
  }),
}))

vi.mock('@/components/organizer/analytics-charts', () => ({
  default: (props: { data: { demographics: { ageGroups: { label: string; value: number }[] } } }) => {
    h.analyticsChartsProps = props
    return <div data-testid="analytics-charts">{JSON.stringify(props.data.demographics.ageGroups)}</div>
  },
}))

vi.mock('@/components/organizer/category-breakdown-chart', () => ({
  default: () => <div data-testid="category-chart">CATEGORY-CHART</div>,
}))

vi.mock('@/components/events/actions', () => ({
  createCategory: vi.fn(async () => ({})),
}))

vi.mock('@/lib/audit', () => ({
  logAudit: vi.fn(async () => undefined),
}))

import OrganizerAnalyticsPage from '@/app/organizer/analytics/page'
import OrganizerEventAnalyticsPage from '@/app/organizer/events/[id]/analytics/page'
import OrganizerFinancialPage from '@/app/organizer/financial/page'
import { NewEventForm } from '@/components/events/new-event-form'
import { AddCategoryDialog } from '@/components/events/add-category-dialog'
import { OrganizerSidebar } from '@/components/layout/organizer-sidebar'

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

beforeEach(() => {
  vi.clearAllMocks()
  h.pathname = '/organizer'
  h.tables = {}
  h.singleTables = {}
  h.analyticsChartsProps = null
  h.rpcMock.mockResolvedValue({ data: [], error: null })
})

afterEach(() => {
  cleanup()
})

describe('#40 Organizer analytics age groups', () => {
  it('calls get_organizer_age_group_counts RPC and passes ordered non-zero buckets', async () => {
    h.tables.events = [{ id: 'ev-1', name: 'KL Run', event_date: '2027-03-01', status: 'published' }]
    h.tables.registrations = [
      { id: 'reg-1', event_id: 'ev-1', runner_id: 'r-1', payment_status: 'paid', checked_in: false, race_categories: { name: '10K', price: 80 } },
      { id: 'reg-2', event_id: 'ev-1', runner_id: 'r-2', payment_status: 'paid', checked_in: true, race_categories: { name: '10K', price: 80 } },
    ]
    h.tables.runner_profiles_safe = [
      { id: 'r-1', full_name: 'A', gender: 'M', t_shirt_size: 'M' },
      { id: 'r-2', full_name: 'B', gender: 'F', t_shirt_size: 'S' },
    ]
    h.rpcMock.mockResolvedValue({
      data: [
        { age_group: '50+', runner_count: '1' },
        { age_group: '20-29', runner_count: 1 },
      ],
      error: null,
    })

    const html = await toHtml(await OrganizerAnalyticsPage())

    expect(h.rpcMock).toHaveBeenCalledWith('get_organizer_age_group_counts')
    expect(html).toContain('[{&quot;label&quot;:&quot;20-29&quot;,&quot;value&quot;:1},{&quot;label&quot;:&quot;50+&quot;,&quot;value&quot;:1}]')
    expect(html).not.toContain('Unknown')
  })

  it('falls back to Unknown count if RPC errors without crashing', async () => {
    h.tables.events = [{ id: 'ev-1', name: 'KL Run', event_date: '2027-03-01', status: 'published' }]
    h.tables.registrations = [
      { id: 'reg-1', event_id: 'ev-1', runner_id: 'r-1', payment_status: 'paid', checked_in: false, race_categories: { name: '10K', price: 80 } },
    ]
    h.rpcMock.mockResolvedValue({ data: null, error: { message: 'rpc missing' } })

    const html = await toHtml(await OrganizerAnalyticsPage())

    expect(html).toContain('[{&quot;label&quot;:&quot;Unknown&quot;,&quot;value&quot;:1}]')
  })

  it('defines migration 109 as a hardened SECURITY DEFINER aggregate-only RPC', () => {
    const sql = readFileSync(
      join(process.cwd(), 'supabase', 'migrations', '109_organizer_age_group_analytics.sql'),
      'utf8',
    )
    expect(sql).toContain('get_organizer_age_group_counts()')
    expect(sql).toMatch(/security definer/i)
    expect(sql).toMatch(/set search_path\s*=\s*''/i)
    expect(sql).toContain('public.get_my_organizer_id()')
    expect(sql).toContain('auth.uid() is not null')
    expect(sql).toMatch(/revoke all on function public\.get_organizer_age_group_counts\(\) from public,\s*anon/i)
    expect(sql).toMatch(/grant execute on function public\.get_organizer_age_group_counts\(\) to authenticated/i)
  })
})

describe('#20 Event analytics wording and zero-registration empty state', () => {
  it('hides (FR-33) and shows share-link empty state for published event with 0 registrations', async () => {
    h.tables.registrations = []
    h.singleTables.events = {
      id: 'ev-1',
      name: 'Penang Run 2027',
      event_date: '2027-05-01',
      location: 'Penang',
      status: 'published',
      slug: 'penang-run-2027',
      race_categories: [{ id: 'c-1', name: '10K', price: 80 }],
    }

    const html = await toHtml(
      await OrganizerEventAnalyticsPage({ params: Promise.resolve({ id: 'ev-1' }) }),
    )

    expect(html).not.toContain('(FR-33)')
    expect(html).toContain('Share your event link')
    expect(html).toContain('Copy public event link')
    expect(html).not.toContain('CATEGORY-CHART')
  })

  it('does not offer a broken public link for draft event with 0 registrations', async () => {
    h.tables.registrations = []
    h.singleTables.events = {
      id: 'ev-2',
      name: 'Draft Run',
      event_date: '2027-06-01',
      location: 'KL',
      status: 'draft',
      slug: null,
      race_categories: [{ id: 'c-1', name: '5K', price: 50 }],
    }

    const html = await toHtml(
      await OrganizerEventAnalyticsPage({ params: Promise.resolve({ id: 'ev-2' }) }),
    )

    expect(html).not.toContain('(FR-33)')
    expect(html).toContain('Publish this event and share your event link')
    expect(html).not.toContain('Copy public event link')
  })

  it('renders CategoryBreakdownChart when event has registrations', async () => {
    h.tables.registrations = [
      { id: 'reg-1', checked_in: false, payment_status: 'paid', runner_id: 'r-1', race_categories: { id: 'c-1' } },
    ]
    h.tables.runner_profiles_safe = [{ id: 'r-1', gender: 'F' }]
    h.singleTables.events = {
      id: 'ev-1',
      name: 'Penang Run 2027',
      event_date: '2027-05-01',
      location: 'Penang',
      status: 'published',
      slug: 'penang-run-2027',
      race_categories: [{ id: 'c-1', name: '10K', price: 80 }],
    }

    const html = await toHtml(
      await OrganizerEventAnalyticsPage({ params: Promise.resolve({ id: 'ev-1' }) }),
    )

    expect(html).toContain('CATEGORY-CHART')
    expect(html).not.toContain('(FR-33)')
  })
})

describe('#37 Event form and add-category dialog wording', () => {
  it('updates outdated placeholder and explains REPC on NewEventForm', () => {
    render(<NewEventForm />)

    expect(screen.queryByPlaceholderText(/2024/)).not.toBeInTheDocument()
    expect(screen.getByPlaceholderText('e.g., KL Marathon 2027')).toBeInTheDocument()
    expect(screen.getByText('Race Entry Pack Collection (REPC) shirt inventory')).toBeInTheDocument()
  })

  it('uses consistent "Add category" submit wording in AddCategoryDialog', async () => {
    render(<AddCategoryDialog eventId="ev-1" />)

    fireEvent.click(screen.getByRole('button', { name: 'Add category' }))

    const buttons = await screen.findAllByRole('button', { name: 'Add category' })
    expect(buttons.some((b) => b.getAttribute('type') === 'submit')).toBe(true)
    expect(screen.queryByRole('button', { name: 'Create Category' })).not.toBeInTheDocument()
  })
})

describe('#38 Organizer sidebar org-name loading state', () => {
  it('shows a loading skeleton before resolving the real organization name', async () => {
    let resolveOrg!: (v: { data: { name: string } | null }) => void
    const orgPromise = new Promise<{ data: { name: string } | null }>((res) => {
      resolveOrg = res
    })
    h.clientGetUser.mockResolvedValue({
      data: { user: { id: 'u-1', app_metadata: { organizer_id: 'org-1' } } },
    })
    h.clientMaybeSingle.mockImplementation(() => orgPromise)

    render(<OrganizerSidebar />)

    expect(screen.queryByText('My organization')).not.toBeInTheDocument()
    expect(screen.getByLabelText('Loading organization name')).toBeInTheDocument()

    resolveOrg({ data: { name: 'Borneo Runners' } })
    await waitFor(() => {
      expect(screen.getByText('Borneo Runners')).toBeInTheDocument()
    })
    expect(screen.queryByLabelText('Loading organization name')).not.toBeInTheDocument()
  })

  it('falls back to "My organization" once loaded with no organizer name', async () => {
    h.clientGetUser.mockResolvedValue({
      data: { user: { id: 'u-1', app_metadata: {} } },
    })
    h.clientMaybeSingle.mockResolvedValue({ data: null })

    render(<OrganizerSidebar />)

    await waitFor(() => {
      expect(screen.getByText('My organization')).toBeInTheDocument()
    })
  })
})

describe('Organizer sidebar user name', () => {
  it('shows the name on the account: organizers have no runner profile', async () => {
    h.clientGetUser.mockResolvedValue({
      data: { user: { id: 'u-1', email: 'aina@example.com', app_metadata: {}, user_metadata: { full_name: 'Aina Rahman' } } },
    })
    h.clientMaybeSingle.mockResolvedValue({ data: null })
    render(<OrganizerSidebar />)
    expect(await screen.findByText('Aina Rahman')).toBeInTheDocument()
  })

  it.each([
    ['/organizer', 'Overview'],
    ['/organizer/events/e1', 'Events'],
    ['/organizer/events/e1/checkin', 'Kit collection'],
    ['/organizer/events/e1/repc', 'Kit collection'],
  ])('marks one current page on %s', (path, title) => {
    h.pathname = path
    h.clientGetUser.mockResolvedValue({ data: { user: null } })
    render(<OrganizerSidebar />)
    expect(screen.getAllByRole('link').filter((a) => a.getAttribute('aria-current')).map((a) => a.textContent)).toEqual([title])
  })
})

describe('#39 Finance KPI card label', () => {
  it('titles the commission RM card "Pelikat Commission (RM)"', async () => {
    h.tables.payments = [
      {
        id: 'p1',
        order_type: 'registration',
        amount: 100,
        gross_amount: 100,
        fee_pct_applied: 5,
        platform_fee_amount: 5,
        net_organizer_amount: 95,
        settlement_status: 'unsettled',
        status: 'completed',
        created_at: '2026-12-01T10:00:00Z',
      },
    ]
    h.tables.payout_batches = []

    const html = await toHtml(await OrganizerFinancialPage())

    expect(html).toContain('>Pelikat Commission (RM)</p>')
    expect(html).not.toContain('>Pelikat Commission (%)</p>')
  })
})
