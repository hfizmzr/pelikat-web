import { fireEvent, render, screen } from '@testing-library/react'
import { act } from 'react'
import { hydrateRoot } from 'react-dom/client'
import { renderToString } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Header } from '@/components/landing/header'
import { ThemeColor } from '@/components/theme-color'
import { ThemeSelect, ThemeToggle } from '@/components/theme-toggle'

const h = vi.hoisted(() => ({
  setTheme: vi.fn(),
  pathname: '/runner',
  state: { theme: 'system', resolvedTheme: 'light', systemTheme: 'light' },
}))
vi.mock('next-themes', () => ({ useTheme: () => ({ ...h.state, setTheme: h.setTheme }) }))
vi.mock('next/navigation', () => ({ usePathname: () => h.pathname }))

beforeEach(() => {
  h.setTheme.mockReset()
  h.pathname = '/runner'
  h.state = { theme: 'system', resolvedTheme: 'light', systemTheme: 'light' }
})

describe('ThemeToggle', () => {
  it('switches away from the device theme and stores that choice', () => {
    render(<ThemeToggle />)
    fireEvent.click(screen.getByRole('button', { name: 'Switch to dark mode' }))
    expect(h.setTheme).toHaveBeenCalledWith('dark')
  })

  it('goes back to following the device when switched back', () => {
    h.state = { theme: 'dark', resolvedTheme: 'dark', systemTheme: 'light' }
    render(<ThemeToggle />)
    fireEvent.click(screen.getByRole('button', { name: 'Switch to light mode' }))
    expect(h.setTheme).toHaveBeenCalledWith('system')
  })
})

describe('ThemeSelect', () => {
  it('shows the stored choice and saves a new one', () => {
    render(<ThemeSelect />)
    expect((screen.getByRole('radio', { name: 'Device' }) as HTMLInputElement).checked).toBe(true)
    fireEvent.click(screen.getByRole('radio', { name: 'Dark' }))
    expect(h.setTheme).toHaveBeenCalledWith('dark')
  })
})

describe('landing page switch', () => {
  it('goes back to following the device when switched back', () => {
    h.state = { theme: 'dark', resolvedTheme: 'dark', systemTheme: 'light' }
    render(<Header />)
    fireEvent.click(screen.getAllByRole('button', { name: 'Switch to light mode' })[0])
    expect(h.setTheme).toHaveBeenCalledWith('system')
  })
})

describe('ThemeColor', () => {
  const tags = () => [...document.querySelectorAll('meta[name="theme-color"]')]

  it('offers both colours while following the device', () => {
    render(<ThemeColor />)
    expect(tags().map((m) => m.getAttribute('media'))).toEqual([
      '(prefers-color-scheme: light)',
      '(prefers-color-scheme: dark)',
    ])
  })

  it('uses the colour picked in the app, whatever the device uses', () => {
    h.state = { theme: 'dark', resolvedTheme: 'dark', systemTheme: 'light' }
    render(<ThemeColor />)
    expect(tags().map((m) => [m.getAttribute('media'), m.getAttribute('content')])).toEqual([[null, '#0f1514']])
  })

  it('switches to the picked colour after a reload', async () => {
    const container = document.createElement('div')
    document.head.innerHTML = renderToString(<ThemeColor />)
    h.state = { theme: 'dark', resolvedTheme: 'dark', systemTheme: 'light' }
    const root = await act(async () => hydrateRoot(container, <ThemeColor />))
    expect(tags().map((m) => m.getAttribute('content'))).toEqual(['#0f1514'])
    await act(async () => root.unmount())
    document.head.innerHTML = ''
  })

  it('matches the white landing page', () => {
    h.pathname = '/'
    render(<ThemeColor />)
    expect(tags().map((m) => m.getAttribute('content'))).toEqual(['#ffffff', '#0f1514'])
  })

  it('leaves public event pages to their own colour', () => {
    h.pathname = '/events/fun-run'
    render(<ThemeColor />)
    expect(tags()).toEqual([])
  })
})
