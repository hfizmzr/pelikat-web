// Covers: organizer event lists show a physical/virtual tag (Task 3,
// 2026-11-21 frontend-ui-fixes). Copy is fixed: "Virtual run" / "Physical".
// Unknown or missing event_type renders nothing — never crashes the row.

import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { EventTypeTag } from '@/components/events/event-type-tag'

describe('EventTypeTag', () => {
  it("event_type 'virtual' renders the Virtual run tag", () => {
    const { container } = render(<EventTypeTag eventType="virtual" />)
    expect(screen.getByText('Virtual run')).not.toBeNull()
    expect(container.querySelector('[aria-hidden="true"]')?.className).toContain('bg-primary')
  })

  it("event_type 'physical' renders the Physical tag", () => {
    const { container } = render(<EventTypeTag eventType="physical" />)
    expect(screen.getByText('Physical')).not.toBeNull()
    // physical is amber (warning dot), distinct from the teal Virtual run dot
    expect(container.querySelector('[aria-hidden="true"]')?.className).toContain('bg-warning')
  })

  it('undefined event_type renders nothing', () => {
    const { container } = render(<EventTypeTag eventType={undefined} />)
    expect(container.firstElementChild).toBeNull()
  })

  it('null event_type renders nothing', () => {
    const { container } = render(<EventTypeTag eventType={null} />)
    expect(container.firstElementChild).toBeNull()
  })

  it('unknown event_type renders nothing', () => {
    const { container } = render(<EventTypeTag eventType="hybrid" />)
    expect(container.firstElementChild).toBeNull()
  })
})
