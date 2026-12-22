// @vitest-environment jsdom
// Covers: FR-77 / migration 104 — the per-batch photo link: preview, late
// validation, and no leftovers when the owner changes.
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

// Radix Select needs layout APIs jsdom lacks; a native select covers the change.
vi.mock('@/components/ui/select', () => ({
  Select: ({ value, onValueChange }: { value: string; onValueChange: (v: string) => void }) => (
    <select aria-label="owner" value={value} onChange={(e) => onValueChange(e.target.value)}>
      <option value="organizer" />
      <option value="pelikat" />
      <option value="third_party" />
    </select>
  ),
  SelectContent: () => null,
  SelectItem: () => null,
  SelectTrigger: () => null,
  SelectValue: () => null,
}))

import { PhotoOwnerFields } from '@/components/events/photo-owner-fields'
import type { PhotoOwnerInput } from '@/lib/photos'

function Form({ initial }: { initial: PhotoOwnerInput }) {
  const [owner, setOwner] = useState(initial)
  return (
    <PhotoOwnerFields
      choices={['organizer', 'third_party']}
      value={owner}
      onChange={setOwner}
    />
  )
}

const text = () => document.body.textContent ?? ''
const type = (input: HTMLElement, value: string) => fireEvent.change(input, { target: { value } })

afterEach(cleanup)

describe('PhotoOwnerFields link', () => {
  it('previews the organizer’s link as it will be printed', () => {
    render(<Form initial={{ type: 'organizer' }} />)
    expect(text()).toContain('No link will be printed, only your organization’s name.')
    type(screen.getByLabelText('Your link (optional)'), 'https://www.larian.example/photos/')
    expect(text()).toContain('Printed on each photo: larian.example/photos')
  })

  it('reports a bad link only after leaving the field, and clears it once fixed', () => {
    render(<Form initial={{ type: 'organizer' }} />)
    const input = screen.getByLabelText('Your link (optional)')
    type(input, 'larian.example')
    expect(text()).not.toContain('Enter a full link')
    fireEvent.blur(input)
    expect(text()).toContain('Enter a full link that starts with https://')
    expect(input.getAttribute('aria-invalid')).toBe('true')
    expect(input.getAttribute('aria-describedby')).toContain('photo-owner-url-error')
    type(input, 'https://larian.example')
    expect(text()).not.toContain('Enter a full link')
    expect(input.getAttribute('aria-invalid')).toBe('false')
  })

  it('does not carry a photographer’s link over to organizer photos', () => {
    render(<Form initial={{ type: 'third_party', name: 'Snap', contactUrl: 'https://wa.me/60123456789' }} />)
    expect(text()).toContain('Printed on each photo: wa.me/60123456789')
    fireEvent.change(screen.getByLabelText('owner'), { target: { value: 'organizer' } })
    expect((screen.getByLabelText('Your link (optional)') as HTMLInputElement).value).toBe('')
  })

  it('says when no photographer link will be printed', () => {
    render(<Form initial={{ type: 'third_party' }} />)
    expect(text()).toContain('No link will be printed, only the photographer’s name.')
  })

  it('offers no link on Pelikat photos', () => {
    render(<Form initial={{ type: 'pelikat' }} />)
    expect(text()).not.toContain('Printed on each photo')
    expect(screen.queryByRole('textbox')).toBeNull()
  })
})
