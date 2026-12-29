// Covers: FR-45 (UC10) — the "still add" notice on the runner profile goes once the IC is saved

import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

const { storeEncryptedIc, push, client, user } = vi.hoisted(() => {
  const row = {
    full_name: 'Aisyah Karim',
    dob: '1995-05-05',
    gender: 'female',
    phone: '0123456789',
    t_shirt_size: 'M',
    emergency_contact_name: 'Farid Karim',
    emergency_contact_phone: '0129876543',
    pdpa_agreed: true,
    ic_encrypted: null,
    ic_document_path: null,
  }
  const builder = {
    select: () => builder,
    eq: () => builder,
    maybeSingle: async () => ({ data: row, error: null }),
    upsert: async () => ({ error: null }),
  }
  return {
    storeEncryptedIc: vi.fn(),
    push: vi.fn(),
    client: { from: () => builder, auth: { signOut: vi.fn() } },
    user: { id: 'user-1', email: 'runner@example.my' },
  }
})

vi.mock('next/navigation', () => ({ useRouter: () => ({ push, refresh: vi.fn() }) }))
vi.mock('@/hooks/use-auth', () => ({ useAuth: () => ({ user }) }))
vi.mock('@/lib/supabase/client', () => ({ createClient: () => client }))
vi.mock('@/lib/actions/account', () => ({ storeEncryptedIc, deleteRunnerAccount: vi.fn() }))
vi.mock('@/lib/bib-cache', () => ({ clearSavedPages: vi.fn() }))
vi.mock('@/components/profile/document-capture', () => ({ default: () => null }))
vi.mock('@/components/theme-toggle', () => ({ ThemeSelect: () => null }))

import RunnerProfilePage from '@/app/runner/profile/page'

afterEach(cleanup)

describe('runner profile: "still add" notice', () => {
  it('shows after a save without an IC, and goes once the IC is saved', async () => {
    storeEncryptedIc.mockResolvedValue({ needs_review: false, warnings: [] })
    render(<RunnerProfilePage />)

    fireEvent.click(await screen.findByRole('button', { name: 'Save profile' }))
    expect(await screen.findByText(/To unlock the app, still add: IC\/passport/)).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText('IC / passport number'), { target: { value: '950505-14-5678' } })
    fireEvent.click(screen.getByRole('button', { name: /save encrypted/i }))

    expect(await screen.findByText('IC number saved securely')).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByText(/still add/)).not.toBeInTheDocument())
  })
})
