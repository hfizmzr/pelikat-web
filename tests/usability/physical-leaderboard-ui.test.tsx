import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { readFileSync } from 'fs'
import { join, dirname } from 'path'
import { fileURLToPath } from 'url'

const { refresh } = vi.hoisted(() => ({ refresh: vi.fn() }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh }),
}))
vi.mock('@/lib/actions/physical-leaderboard', () => ({
  importPhysicalLeaderboardResults: vi.fn(() => Promise.resolve({ ok: true, count: 1 })),
  deletePhysicalLeaderboardEntry: vi.fn(() => Promise.resolve({ ok: true })),
  clearPhysicalLeaderboard: vi.fn(() => Promise.resolve({ ok: true })),
}))
vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({ rpc: vi.fn() }),
}))

import { deletePhysicalLeaderboardEntry, importPhysicalLeaderboardResults } from '@/lib/actions/physical-leaderboard'
import { PhysicalLeaderboardManager } from '@/components/organizer/physical-leaderboard-manager'
import { ComplimentaryGuestsClient } from '@/components/events/complimentary-guests-client'

const here = dirname(fileURLToPath(import.meta.url))

describe('Physical run organizer leaderboard UI', () => {
  it('organizer leaderboard page gates import manager strictly away from virtual events', () => {
    const pageSrc = readFileSync(
      join(here, '..', '..', 'src', 'app', 'organizer', 'events', '[id]', 'leaderboard', 'page.tsx'),
      'utf-8'
    )
    expect(pageSrc).toContain("const isVirtual = event.event_type === 'virtual'")
    expect(pageSrc).toContain('if (!isVirtual)')
    expect(pageSrc).toContain('<PhysicalLeaderboardManager')
  })

  it('opens the CSV / Manual entry dialog and previews pasted CSV rows', () => {
    render(
      <PhysicalLeaderboardManager
        eventId="11111111-1111-4111-8111-111111111111"
        eventName="KL City 10K"
        resultsPublished={false}
        results={[]}
        resultsVersion="v1"
        categories={[{ id: 'cat-1', name: '10K Open' }]}
        registrations={[
          {
            id: 'reg-1',
            bib_number: 'A001',
            runner_id: 'run-1',
            full_name: 'Ahmad Razak',
            gender: 'M',
            category_id: 'cat-1',
            category_name: '10K Open',
          },
        ]}
      />
    )

    fireEvent.click(screen.getAllByRole('button', { name: /Import \/ Input Results/i })[0])
    expect(screen.getByRole('tab', { name: /Upload \/ Paste CSV/i })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: /Manual Entry/i })).toBeInTheDocument()

    const textarea = screen.getByLabelText(/Or paste CSV/i)
    fireEvent.change(textarea, {
      target: { value: 'BIB,Time\nA001,00:42:15' },
    })

    expect(screen.getByText(/Preview: 1 row ready/i)).toBeInTheDocument()
    expect(screen.getByText('Ahmad Razak')).toBeInTheDocument()
    expect(screen.getByText('00:42:15')).toBeInTheDocument()

    // Hovering the info icon reveals the CSV format instructions and example.
    const infoBtn = screen.getByRole('button', { name: /Leaderboard CSV format information/i })
    fireEvent.mouseEnter(infoBtn)
    expect(screen.getByText('Leaderboard CSV / TSV format')).toBeInTheDocument()
    expect(screen.getByText(/Maximum 5,000 rows per import/i)).toBeInTheDocument()
    expect(screen.getByText(/1,A001,Ahmad Razak,00:42:15,10K Open,M,10/)).toBeInTheDocument()
  })

  it('shows hoverable CSV format info on complimentary guests bulk import', () => {
    vi.useFakeTimers()
    try {
      render(
        <ComplimentaryGuestsClient
          eventId="11111111-1111-4111-8111-111111111111"
          categories={[{ id: 'cat-1', name: '10K Open' }]}
        />
      )

      const infoBtn = screen.getByRole('button', { name: /Guest CSV format information/i })
      fireEvent.mouseEnter(infoBtn)
      expect(screen.getByText('Guest CSV format')).toBeInTheDocument()
      expect(screen.getByText(/First row must be column headers/i)).toBeInTheDocument()
      expect(screen.getByText(/name,email,phone,category,role/)).toBeInTheDocument()

      // Clicking while hovered pins the popover open even past the 150ms hover-close delay.
      fireEvent.click(infoBtn)
      fireEvent.mouseLeave(infoBtn)
      act(() => {
        vi.advanceTimersByTime(200)
      })
      expect(screen.getByText('Guest CSV format')).toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })

  it('parses Excel UTF-8 BOM CSV files in complimentary guests bulk import', async () => {
    render(
      <ComplimentaryGuestsClient
        eventId="11111111-1111-4111-8111-111111111111"
        categories={[{ id: 'cat-1', name: '10K Open' }]}
      />
    )

    const fileInput = screen.getByLabelText(/Bulk import \(CSV\)/i)
    const bomCsv = '\uFEFFname,email,phone,category,role\nAhmad Razak,ahmad@example.com,0123456789,10K Open,pacer'
    const file = new File([bomCsv], 'guests.csv', { type: 'text/csv' })
    Object.defineProperty(file, 'text', { value: () => Promise.resolve(bomCsv) })

    fireEvent.change(fileInput, { target: { files: [file] } })

    expect(await screen.findByText('1 guests ready to import')).toBeInTheDocument()
    expect(screen.getByText('Ahmad Razak')).toBeInTheDocument()

    // Selecting a malformed replacement CSV clears previously staged rows.
    const badCsv = 'name,email\n"Broken Quote'
    const badFile = new File([badCsv], 'bad.csv', { type: 'text/csv' })
    Object.defineProperty(badFile, 'text', { value: () => Promise.resolve(badCsv) })
    fireEvent.change(fileInput, { target: { files: [badFile] } })

    expect(await screen.findByText(/unterminated quoted field/i)).toBeInTheDocument()
    expect(screen.queryByText('1 guests ready to import')).not.toBeInTheDocument()
  })
})

describe('Saving results keeps the ones already there', () => {
  const importMock = vi.mocked(importPhysicalLeaderboardResults)
  const saved = [1, 2].map((rank) => ({
    id: `res-${rank}`,
    rank,
    bib_number: `A00${rank}`,
    runner_name: `Runner ${rank}`,
    finish_time_sec: 2400 + rank,
    category_name: null,
    gender: null,
    distance_km: null,
    runner_id: null,
    registration_id: null,
  })) as unknown as React.ComponentProps<typeof PhysicalLeaderboardManager>['results']

  const openWithCsv = (results: typeof saved, csv: string) => {
    render(
      <PhysicalLeaderboardManager
        eventId="11111111-1111-4111-8111-111111111111"
        eventName="KL City 10K"
        resultsPublished
        results={results}
        resultsVersion="v1"
        categories={[]}
        registrations={[]}
      />
    )
    fireEvent.click(screen.getAllByRole('button', { name: /Import \/ Input Results/i })[0])
    fireEvent.change(screen.getByLabelText(/Or paste CSV/i), { target: { value: csv } })
  }
  const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save leaderboard results' }))
  const chooseReplace = async () => {
    fireEvent.keyDown(screen.getByLabelText('Save mode'), { key: 'Enter' })
    fireEvent.click(await screen.findByRole('option', { name: 'Replace existing leaderboard' }))
  }

  beforeEach(() => {
    importMock.mockClear()
    Element.prototype.scrollIntoView = vi.fn()
    Element.prototype.hasPointerCapture = vi.fn(() => false)
  })

  it('adds to saved results by default and ranks after them', async () => {
    openWithCsv(saved, 'BIB,Name,Time\nA003,New Runner,00:50:00')
    save()
    await waitFor(() => expect(importMock).toHaveBeenCalledTimes(1))
    expect(importMock.mock.calls[0][1]).toMatchObject({ mode: 'append', rows: [{ rank: 3, bib_number: 'A003' }] })
  })

  it('refuses to add a BIB that is already on the leaderboard', async () => {
    openWithCsv(saved, 'BIB,Name,Time\na001,Runner 1,00:40:01')
    save()
    expect(await screen.findByText(/Already on the leaderboard: a001/)).toBeInTheDocument()
    expect(importMock).not.toHaveBeenCalled()
  })

  it('asks before replacing, and cancelling saves nothing', async () => {
    openWithCsv(saved, 'BIB,Name,Time\nA003,New Runner,00:50:00')
    await chooseReplace()
    save()
    const dialog = await screen.findByRole('alertdialog')
    expect(dialog).toHaveTextContent('This deletes the 2 saved results')
    expect(dialog).toHaveTextContent('only the 1 row you entered')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(importMock).not.toHaveBeenCalled()

    save()
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Replace results' }))
    await waitFor(() => expect(importMock).toHaveBeenCalledTimes(1))
    expect(importMock.mock.calls[0][1]).toMatchObject({ mode: 'replace', seenVersion: 'v1' })
  })

  it('loads the latest results when someone else changed them', async () => {
    refresh.mockClear()
    importMock.mockResolvedValueOnce({ ok: false, stale: true, error: 'The leaderboard changed' })
    openWithCsv([], 'BIB,Name,Time\nA001,Runner 1,00:40:01')
    save()
    expect(await screen.findByText('The leaderboard changed')).toBeInTheDocument()
    expect(refresh).toHaveBeenCalledTimes(1)
  })

  it('numbers manual rows again when new results arrive', async () => {
    const props = { eventId: '11111111-1111-4111-8111-111111111111', eventName: 'KL City 10K', resultsPublished: true, categories: [], registrations: [] }
    const { rerender } = render(<PhysicalLeaderboardManager {...props} results={saved.slice(0, 1)} resultsVersion="v1" />)
    fireEvent.click(screen.getAllByRole('button', { name: /Import \/ Input Results/i })[0])
    fireEvent.mouseDown(screen.getByRole('tab', { name: /Manual Entry/i }))
    expect(await screen.findByDisplayValue('2')).toBeInTheDocument()
    rerender(<PhysicalLeaderboardManager {...props} results={saved} resultsVersion="v2" />)
    expect(await screen.findByDisplayValue('3')).toBeInTheDocument()
  })

  it('does not ask on the first import', async () => {
    openWithCsv([], 'BIB,Name,Time\nA001,Runner 1,00:40:01')
    save()
    await waitFor(() => expect(importMock).toHaveBeenCalledTimes(1))
    expect(importMock.mock.calls[0][1]).toMatchObject({ mode: 'replace' })
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })

  it('asks before removing one saved result', async () => {
    const deleteMock = vi.mocked(deletePhysicalLeaderboardEntry)
    openWithCsv(saved, '')
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Remove Runner 2' }))
    const dialog = await screen.findByRole('alertdialog')
    expect(deleteMock).not.toHaveBeenCalled()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove result' }))
    await waitFor(() => expect(deleteMock).toHaveBeenCalledWith('11111111-1111-4111-8111-111111111111', 'res-2'))
  })
})
