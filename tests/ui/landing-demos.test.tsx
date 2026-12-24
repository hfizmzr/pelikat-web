import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DashboardDemo } from '@/components/landing/dashboard-demo'
import { CATEGORIES, GROSS, RUNNERS, STREAMS } from '@/components/landing/demo-data'
import { EntryDemo, KitDemo, PaymentDemo, PhotoDemo } from '@/components/landing/feature-demos'

let reducedMotion = false

beforeEach(() => {
  reducedMotion = false
  vi.useFakeTimers()
  vi.stubGlobal('matchMedia', () => ({ matches: reducedMotion, addEventListener() {}, removeEventListener() {} }))
  // Everything counts as on screen
  vi.stubGlobal('IntersectionObserver', class {
    constructor(private cb: (entries: { isIntersecting: boolean }[]) => void) {}
    observe() { this.cb([{ isIntersecting: true }]) }
    disconnect() {}
  })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms))
const placesFilled = () => screen.getByTestId('places-filled').textContent
const openPage = (name: string) => fireEvent.mouseDown(screen.getByRole('tab', { name }), { button: 0 })

describe('sample numbers', () => {
  it('agree with each other', () => {
    expect(CATEGORIES.reduce((sum, c) => sum + c.price * c.filled, 0)).toBe(STREAMS[0].amount)
    expect(STREAMS.reduce((sum, s) => sum + s.amount, 0)).toBe(GROSS)
    expect(new Set(RUNNERS.map((r) => r.bib)).size).toBe(RUNNERS.length)
  })
})

describe('DashboardDemo', () => {
  it('takes new entries while it is on screen, and stops by itself', () => {
    render(<DashboardDemo />)
    expect(placesFilled()).toBe('2,174')
    wait(2600)
    expect(placesFilled()).toBe('2,175')
    expect(screen.getByText(RUNNERS[5].name)).toBeInTheDocument()
    wait(60_000)
    expect(placesFilled()).toBe('2,181')
    expect(screen.queryByRole('button', { name: 'Pause demo' })).not.toBeInTheDocument()
  })

  it('can be paused and played again', () => {
    render(<DashboardDemo />)
    fireEvent.click(screen.getByRole('button', { name: 'Pause demo' }))
    wait(10_000)
    expect(placesFilled()).toBe('2,174')
    fireEvent.click(screen.getByRole('button', { name: 'Play demo' }))
    wait(2600)
    expect(placesFilled()).toBe('2,175')
  })

  it('stays still for people who ask for less motion', () => {
    reducedMotion = true
    render(<DashboardDemo />)
    wait(10_000)
    expect(placesFilled()).toBe('2,174')
  })

  it('opens the other pages and searches the runners', () => {
    render(<DashboardDemo />)
    openPage('Finance')
    expect(screen.getByText('RM158,615')).toBeInTheDocument()
    openPage('Runners')
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '5k-0342' } })
    expect(screen.getByText('Priya Nair')).toBeInTheDocument()
    expect(screen.queryByText('Lim Wei Jie')).not.toBeInTheDocument()
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'zzz' } })
    expect(screen.getByText('No runner matches that search')).toBeInTheDocument()
  })
})

describe('feature demos', () => {
  it('shows the price and places of the picked category', () => {
    render(<EntryDemo />)
    fireEvent.click(screen.getByRole('radio', { name: /5K/ }))
    expect(screen.getByText('Register, RM45')).toBeInTheDocument()
    expect(screen.getByText(/115 places left/)).toBeInTheDocument()
  })

  it('confirms the pending payments, then rests', () => {
    render(<PaymentDemo code={null} />)
    expect(screen.getAllByText('Pending')).toHaveLength(2)
    wait(1100)
    expect(screen.getAllByText('Pending')).toHaveLength(1)
    wait(20_000)
    expect(screen.queryByText('Pending')).not.toBeInTheDocument()
    expect(within(screen.getByRole('table')).getAllByText('Paid')).toHaveLength(6)
  })

  it('stops a second kit for the same bib', () => {
    render(<KitDemo code={null} />)
    fireEvent.click(screen.getByRole('button', { name: 'Hand over kit' }))
    expect(screen.getByText('Kit handed over')).toBeInTheDocument()
    expect(within(screen.getByRole('list')).getByText('21K-0457')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Scan it again at Booth 2' }))
    expect(screen.getByText('Already collected')).toBeInTheDocument()
    // The refused scan points at the first hand-over instead of adding a row
    const rows = within(screen.getByRole('list')).getAllByRole('listitem')
    expect(rows).toHaveLength(4)
    expect(rows[0]).toHaveTextContent('Scanned again at Booth 2, no kit given')
    fireEvent.click(screen.getByRole('button', { name: 'Start again' }))
    expect(within(screen.getByRole('list')).queryByText('21K-0457')).not.toBeInTheDocument()
  })

  it('highlights one bib at a time', () => {
    render(<PhotoDemo />)
    fireEvent.click(screen.getByRole('button', { name: '159?, needs review' }))
    expect(screen.getByRole('button', { name: '159?, needs review' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Bib 79, matched' })).toHaveAttribute('aria-pressed', 'false')
  })
})
