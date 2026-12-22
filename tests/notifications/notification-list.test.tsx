// Covers: FR-32 (UC17) notification inbox — empty state wording per audience

import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'

const h = vi.hoisted(() => ({ rows: [] as unknown[] }))

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock('@/lib/supabase/client', () => ({ createClient: vi.fn() }))
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    from: () => {
      const b = { select: () => b, order: () => b, limit: async () => ({ data: h.rows }) }
      return b
    },
  }),
}))

const { NotificationList } = await import('@/components/notifications/notification-list')
const { default: OrganizerNotificationsPage } = await import('@/app/organizer/notifications/page')

describe('notification inbox empty state', () => {
  it('tells runners what they will receive', () => {
    render(<NotificationList items={[]} />)
    expect(screen.getByText(/Registration confirmations, results and messages from organizers/)).toBeInTheDocument()
  })

  it('does not show runner wording to organizers, and points them to where messages are sent', async () => {
    render(await OrganizerNotificationsPage())
    expect(screen.getByText('No notifications yet')).toBeInTheDocument()
    expect(screen.queryByText(/messages from organizers/)).not.toBeInTheDocument()
    expect(screen.queryByText(/payments/i)).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Events' })).toHaveAttribute('href', '/organizer/events')
  })
})
