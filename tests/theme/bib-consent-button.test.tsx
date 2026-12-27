// Covers: UC12 Alt Flow #4 — offline proxy collection consent button UX

import { describe, it, expect, afterEach } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import { BibConsentButton } from '@/components/runner/bib-consent-button'

const originalOnLine = Object.getOwnPropertyDescriptor(window.navigator, 'onLine')

function setOnLine(value: boolean) {
  Object.defineProperty(window.navigator, 'onLine', {
    configurable: true,
    get: () => value,
  })
}

afterEach(() => {
  if (originalOnLine) {
    Object.defineProperty(window.navigator, 'onLine', originalOnLine)
  }
})

describe('BibConsentButton', () => {
  it('renders a link to the consent page when online', () => {
    setOnLine(true)
    render(<BibConsentButton href="/runner/events/evt-1/bib/consent" />)

    const link = screen.getByRole('link', { name: 'Generate proxy collection code' })
    expect(link).toHaveAttribute('href', '/runner/events/evt-1/bib/consent')
    expect(screen.queryByText('Requires an internet connection')).not.toBeInTheDocument()
  })

  it('renders a disabled button with an offline hint when offline', () => {
    setOnLine(false)
    render(<BibConsentButton href="/runner/events/evt-1/bib/consent" />)

    const button = screen.getByRole('button', { name: 'Generate proxy collection code' })
    expect(button).toBeDisabled()
    expect(screen.queryByRole('link', { name: 'Generate proxy collection code' })).not.toBeInTheDocument()
    expect(screen.getByText('Requires an internet connection')).toBeInTheDocument()
  })

  it('reacts to window offline and online events', () => {
    setOnLine(true)
    render(<BibConsentButton href="/runner/events/evt-1/bib/consent" />)

    expect(screen.getByRole('link', { name: 'Generate proxy collection code' })).toBeInTheDocument()

    act(() => {
      setOnLine(false)
      window.dispatchEvent(new Event('offline'))
    })
    expect(screen.getByRole('button', { name: 'Generate proxy collection code' })).toBeDisabled()
    expect(screen.getByText('Requires an internet connection')).toBeInTheDocument()

    act(() => {
      setOnLine(true)
      window.dispatchEvent(new Event('online'))
    })
    expect(screen.getByRole('link', { name: 'Generate proxy collection code' })).toBeInTheDocument()
  })
})
