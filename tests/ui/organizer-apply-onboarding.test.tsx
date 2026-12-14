// Covers: FR-01 / Track 1 — organizer apply page ("RM 0 upfront") & T&C modal + bank details form

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'

const { push, submitOrganizerApplication } = vi.hoisted(() => ({
  push: vi.fn(),
  submitOrganizerApplication: vi.fn(),
}))

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace: vi.fn(), back: vi.fn() }),
}))

vi.mock('@/lib/actions/organizer', () => ({
  submitOrganizerApplication,
}))

import OrganizerApplyPage from '@/app/organizer/apply/page'

beforeEach(() => {
  vi.clearAllMocks()
  submitOrganizerApplication.mockResolvedValue({ ok: true })
})
afterEach(() => cleanup())

describe('OrganizerApplyPage & ApplyForm (Track 1)', () => {
  it('displays RM 0 upfront + commission per transaction and opens T&C modal in ApplyForm', async () => {
    render(<OrganizerApplyPage />)

    expect(screen.getByText('RM 0 upfront')).toBeInTheDocument()
    expect(screen.getByText('Commission deducted per transaction')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /Apply as organizer/i }))

    const submitBtn = screen.getByRole('button', { name: /Submit application/i })
    expect(submitBtn).toBeDisabled()

    // Open Organizer T&C modal
    fireEvent.click(screen.getByRole('button', { name: /Organizer Terms & Conditions/i }))
    expect(await screen.findByText(/1\. Centralized Payment Collection/i)).toBeInTheDocument()
    expect(screen.getByText(/2\. Variable Platform Commission/i)).toBeInTheDocument()
    expect(screen.getByText(/3\. Post-Close Bank Payouts/i)).toBeInTheDocument()
    expect(screen.getByText(/4\. Organizer-Handled Merch Delivery/i)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /Accept Terms/i }))
    await waitFor(() => expect(submitBtn).toBeEnabled())
  })
})
