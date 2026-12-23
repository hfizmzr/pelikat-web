// Covers: UAT #1, #2, #3, #14, #16, #33 (Admin / Organizers / Overview / Sidebar / Apply)

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor, act } from '@testing-library/react'
import { readFileSync } from 'fs'
import { join } from 'path'

const mocks = vi.hoisted(() => ({
  insert: vi.fn(),
  update: vi.fn(),
  selectSingle: vi.fn(),
  order: vi.fn(),
  countResult: { count: 2 },
  getUser: vi.fn(),
  invoke: vi.fn(),
  serverOrganizers: [] as Array<Record<string, unknown>>,
  serverAuditLogs: [] as Array<Record<string, unknown>>,
  push: vi.fn(),
}))

function createMockClient() {
  return {
    auth: {
      getUser: mocks.getUser,
      signOut: vi.fn(async () => ({})),
    },
    functions: {
      invoke: mocks.invoke,
    },
    from: vi.fn((table: string) => {
      if (table === 'organizers') {
        return {
          insert: (payload: Record<string, unknown>) => {
            mocks.insert(payload)
            return { select: () => ({ single: mocks.selectSingle }) }
          },
          update: (payload: Record<string, unknown>) => {
            mocks.update(payload)
            return {
              eq: () => ({
                select: () => ({ single: mocks.selectSingle }),
              }),
            }
          },
          select: (_cols?: string, opts?: { count?: string; head?: boolean }) => {
            if (opts?.head) {
              return {
                eq: () => Promise.resolve(mocks.countResult),
              }
            }
            return {
              order: mocks.order,
              eq: () => ({ single: mocks.selectSingle }),
            }
          },
          delete: () => ({ eq: () => Promise.resolve({ error: null }) }),
        }
      }
      return {
        insert: vi.fn(async () => ({ error: null })),
        select: () => ({ order: () => Promise.resolve({ data: [], error: null }) }),
      }
    }),
  }
}

vi.mock('@/lib/supabase/client', () => ({
  createClient: () => createMockClient(),
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    from: (table: string) => {
      if (table === 'organizers') {
        return {
          select: (_cols?: string, opts?: { count?: string; head?: boolean }) => {
            if (opts?.head) {
              return {
                count: mocks.serverOrganizers.length,
                eq: () =>
                  Promise.resolve({
                    count: mocks.serverOrganizers.filter((o) => o.is_active).length,
                  }),
              }
            }
            return {
              order: () => ({
                limit: () => Promise.resolve({ data: mocks.serverOrganizers }),
              }),
            }
          },
        }
      }
      if (table === 'events') {
        return { select: () => Promise.resolve({ count: 3 }) }
      }
      if (table === 'audit_log') {
        return {
          select: () => ({
            order: () => ({
              limit: () => Promise.resolve({ data: mocks.serverAuditLogs }),
            }),
          }),
        }
      }
      if (table === 'platform_settings') {
        return { select: () => Promise.resolve({ data: [] }) }
      }
      return { select: () => Promise.resolve({ data: [] }) }
    },
  }),
}))

vi.mock('@/lib/supabase/admin-counts', () => ({
  countAllRegistrationsForAdmin: async () => 12,
}))

vi.mock('@/components/admin/storage-usage', () => ({
  StorageUsage: () => <div data-testid="storage-usage" />,
}))

vi.mock('@/components/admin/health-monitor', () => ({
  HealthMonitor: () => <div data-testid="health-monitor" />,
}))

vi.mock('@/lib/audit', () => ({
  logAudit: vi.fn(async () => ({ error: null })),
}))

vi.mock('@/lib/actions/organizer', () => ({
  submitOrganizerApplication: vi.fn(async () => ({ ok: true })),
}))

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mocks.push, replace: vi.fn(), back: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/admin/organizers',
}))

import { OrganizerFormDialog } from '@/components/admin/organizer-form'
import AdminOrganizersPage from '@/app/admin/organizers/page'
import AdminDashboard from '@/app/admin/page'
import ApplyForm from '@/components/organizer/apply-form'
import { AdminSidebar, notifyOrganizersChanged } from '@/components/layout/admin-sidebar'

beforeEach(() => {
  vi.clearAllMocks()
  mocks.getUser.mockResolvedValue({ data: { user: { id: 'u-1', email: 'admin@pelikat.com' } } })
  mocks.countResult = { count: 2 }
  mocks.invoke.mockResolvedValue({ data: { success: true }, error: null })
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('UAT #1, #2, #33: OrganizerFormDialog & ApplyForm', () => {
  it('shows inline "This slug is already taken" instead of alert() on duplicate slug', async () => {
    const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => {})
    mocks.selectSingle.mockResolvedValueOnce({
      data: null,
      error: {
        code: '23505',
        message: 'duplicate key value violates unique constraint "organizers_slug_key"',
      },
    })

    render(
      <OrganizerFormDialog open={true} onOpenChange={vi.fn()} onSuccess={vi.fn()} />
    )

    fireEvent.change(screen.getByLabelText('Organizer name'), { target: { value: 'KL Run' } })
    fireEvent.change(screen.getByLabelText('URL slug'), { target: { value: 'kl-run' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create organizer' }))

    expect(await screen.findByText('This slug is already taken')).toBeInTheDocument()
    expect(screen.getByLabelText('URL slug')).toHaveAttribute('aria-invalid', 'true')
    expect(alertSpy).not.toHaveBeenCalled()

    fireEvent.change(screen.getByLabelText('URL slug'), { target: { value: 'kl-run-2' } })
    expect(screen.queryByText('This slug is already taken')).not.toBeInTheDocument()
    expect(screen.getByLabelText('URL slug')).toHaveAttribute('aria-invalid', 'false')
  })

  it('shows and clears duplicate contact-email error on the email field without hiding form errors', async () => {
    mocks.selectSingle.mockResolvedValueOnce({
      data: null,
      error: {
        code: '23505',
        message: 'duplicate key value violates unique constraint "organizers_contact_email_key"',
      },
    })

    render(
      <OrganizerFormDialog open={true} onOpenChange={vi.fn()} onSuccess={vi.fn()} />
    )

    fireEvent.change(screen.getByLabelText('Organizer name'), { target: { value: 'KL Run' } })
    fireEvent.change(screen.getByLabelText('URL slug'), { target: { value: 'kl-run' } })
    fireEvent.change(screen.getByLabelText('Contact email'), { target: { value: 'dup@klrun.my' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create organizer' }))

    expect(await screen.findByText('This contact email is already registered')).toBeInTheDocument()
    expect(screen.getByLabelText('Contact email')).toHaveAttribute('aria-invalid', 'true')

    fireEvent.change(screen.getByLabelText('Contact email'), { target: { value: 'new@klrun.my' } })
    expect(screen.queryByText('This contact email is already registered')).not.toBeInTheDocument()
    expect(screen.getByLabelText('Contact email')).toHaveAttribute('aria-invalid', 'false')
  })

  it('sets approved_at when admin creates an organizer (#2)', async () => {
    mocks.selectSingle
      .mockResolvedValueOnce({ data: { id: 'org-1' }, error: null })
      .mockResolvedValueOnce({
        data: {
          id: 'org-1',
          name: 'KL City Run',
          slug: 'kl-city-run',
          contact_email: null,
          is_active: true,
          approved_at: '2026-12-23T00:00:00.000Z',
          rejected_at: null,
          created_at: '2026-12-23T00:00:00.000Z',
        },
        error: null,
      })

    render(
      <OrganizerFormDialog open={true} onOpenChange={vi.fn()} onSuccess={vi.fn()} />
    )

    fireEvent.change(screen.getByLabelText('Organizer name'), { target: { value: 'KL City Run' } })
    fireEvent.change(screen.getByLabelText('URL slug'), { target: { value: 'kl-city-run' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create organizer' }))

    await waitFor(() => expect(mocks.insert).toHaveBeenCalledTimes(1))
    expect(mocks.insert.mock.calls[0][0].approved_at).toEqual(expect.any(String))
    expect(mocks.insert.mock.calls[0][0].is_active).toBe(true)
  })

  it('replaces Jakarta Marathon placeholder on both admin and apply forms (#33)', () => {
    render(
      <OrganizerFormDialog open={true} onOpenChange={vi.fn()} onSuccess={vi.fn()} />
    )
    expect(screen.getByPlaceholderText('e.g., Kuala Lumpur City Run')).toBeInTheDocument()
    expect(screen.getByPlaceholderText('kuala-lumpur-city-run')).toBeInTheDocument()
    expect(screen.queryByPlaceholderText(/jakarta/i)).not.toBeInTheDocument()

    cleanup()
    render(<ApplyForm />)
    expect(screen.getByPlaceholderText('e.g., Kuala Lumpur City Run')).toBeInTheDocument()
    expect(screen.queryByPlaceholderText(/jakarta/i)).not.toBeInTheDocument()
  })
})

describe('UAT #2, #3, #14: AdminOrganizersPage & AdminSidebar', () => {
  it('separates active, inactive admin-created, pending, and rejected organizers and counts only active ones', async () => {
    mocks.order.mockResolvedValueOnce({
      data: [
        {
          id: 'org-active',
          name: 'KL City Runners',
          slug: 'kl-city-runners',
          contact_email: 'kl@test.my',
          is_active: true,
          approved_at: '2026-10-01T00:00:00Z',
          rejected_at: null,
          created_at: '2026-10-01T00:00:00Z',
        },
        {
          id: 'org-inactive',
          name: 'Putrajaya Striders',
          slug: 'putrajaya-striders',
          contact_email: 'pj@test.my',
          is_active: false,
          approved_at: '2026-09-01T00:00:00Z',
          rejected_at: null,
          created_at: '2026-09-01T00:00:00Z',
        },
        {
          id: 'org-pending',
          name: 'Penang Runners Club',
          slug: 'penang-runners',
          contact_email: 'pg@test.my',
          is_active: false,
          approved_at: null,
          rejected_at: null,
          created_at: '2026-12-01T00:00:00Z',
        },
        {
          id: 'org-rejected',
          name: 'Borneo Trail Crew',
          slug: 'borneo-trail-crew',
          contact_email: 'borneo@test.my',
          is_active: false,
          approved_at: null,
          rejected_at: '2026-12-05T00:00:00Z',
          created_at: '2026-11-20T00:00:00Z',
        },
      ],
    })

    render(<AdminOrganizersPage />)

    const rejectedRow = (await screen.findByText('Borneo Trail Crew')).closest('tr')
    expect(screen.getByText('Rejected applications')).toBeInTheDocument()
    expect(rejectedRow).toHaveTextContent('Rejected')

    // Deactivated admin-created organizer stays in Organizers table, NOT Pending
    const inactiveRow = screen.getByText('Putrajaya Striders').closest('tr')
    expect(inactiveRow).toHaveTextContent('Inactive')
    expect(inactiveRow).not.toHaveTextContent('Approve')

    // Pending applications still shows the real pending applicant
    const pendingRow = screen.getByText('Penang Runners Club').closest('tr')
    expect(pendingRow).toHaveTextContent('Approve')

    // Active organizers heading count must be 1 (only KL City Runners), not 2
    const activeHeading = screen.getByRole('heading', { name: 'Active organizers' })
    expect(activeHeading.parentElement).toHaveTextContent('1')
  })

  it('refreshes sidebar active organizer badge when notifyOrganizersChanged() fires (#14)', async () => {
    mocks.countResult = { count: 2 }
    render(<AdminSidebar />)

    expect(await screen.findByText('2')).toBeInTheDocument()

    mocks.countResult = { count: 1 }
    await act(async () => {
      notifyOrganizersChanged()
    })

    expect(await screen.findByText('1')).toBeInTheDocument()
  })
})

describe('UAT #3, #16: AdminDashboard overview', () => {
  it('shows Rejected badge for rejected organizers and formats audit times in Asia/Kuala_Lumpur', async () => {
    mocks.serverOrganizers = [
      {
        id: 'org-rejected',
        name: 'Borneo Trail Crew',
        slug: 'borneo-trail-crew',
        contact_email: 'borneo@test.my',
        is_active: false,
        rejected_at: '2026-12-05T00:00:00Z',
      },
      {
        id: 'org-inactive',
        name: 'Putrajaya Striders',
        slug: 'putrajaya-striders',
        contact_email: 'pj@test.my',
        is_active: false,
        rejected_at: null,
      },
    ]
    // 02:15 UTC = 10:15 MYT (UTC+8)
    mocks.serverAuditLogs = [
      { id: 'log-1', action: 'admin_reject_organizer', created_at: '2026-12-23T02:15:00.000Z' },
    ]

    const ui = await AdminDashboard()
    render(ui)

    expect(screen.getByText('Rejected')).toBeInTheDocument()
    expect(screen.getByText('Inactive')).toBeInTheDocument()

    const expectedTime = new Date('2026-12-23T02:15:00.000Z').toLocaleTimeString('en-MY', {
      timeZone: 'Asia/Kuala_Lumpur',
      hour: '2-digit',
      minute: '2-digit',
    })
    expect(screen.getByText(expectedTime)).toBeInTheDocument()
  })
})

describe('Migration 108 safety guards', () => {
  it('backfills only admin-created organizers and excludes pending/rejected/T&C rows', () => {
    const sql = readFileSync(
      join(process.cwd(), 'supabase', 'migrations', '108_backfill_admin_organizer_approved_at.sql'),
      'utf-8'
    )
    expect(sql).toContain('o.approved_at is null')
    expect(sql).toContain('o.rejected_at is null')
    expect(sql).toContain('o.terms_accepted_at is null')
    expect(sql).toContain("a.action = 'INSERT organizers'")
    expect(sql).toContain("a.new_data ->> 'is_active'")
  })
})
