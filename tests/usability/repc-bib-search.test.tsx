// Covers: FR-23, FR-24, FR-26 (UC06/UC07) — BIB search asks before checking in,
// repeat check-ins look different from new ones; desktop and phone scanner.

import { Suspense } from 'react'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const camera = vi.hoisted(() => ({ decode: null as null | ((text: string) => unknown) }))
vi.mock('html5-qrcode', () => ({
  Html5Qrcode: class {
    start = vi.fn(async (_camera: unknown, _config: unknown, onDecode: (text: string) => unknown) => {
      camera.decode = onDecode
    })
    stop = vi.fn(async () => {})
    clear = vi.fn()
  },
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/lib/supabase/client', () => {
  const b: Record<string, unknown> = {}
  let id: unknown = null
  for (const m of ['select', 'in', 'gte', 'order', 'limit']) b[m] = () => b
  b.eq = (col: string, value: unknown) => {
    if (col === 'id') id = value
    return b
  }
  // evt-1 when asked for by id, else the organizer's next race
  b.maybeSingle = async () => {
    const found = id === 'evt-1' ? { id: 'evt-1', name: 'KL Night Run' } : { id: 'evt-2', name: 'Penang Run' }
    id = null
    return { data: found, error: null }
  }
  const client = {
    auth: { getUser: async () => ({ data: { user: { app_metadata: { organizer_id: 'org-1' } } } }) },
    from: () => b,
  }
  return { createClient: () => client }
})

const { toast } = await import('sonner')
const { RepcScanner } = await import('@/components/repc/repc-scanner')
const { default: MobileScannerPage } = await import('@/app/organizer/mobile/scanner/page')

const preview = {
  qrPayload: null, runnerName: 'Abu Runner', bibNumber: 'A001', shirtSize: 'M',
  alreadyCheckedIn: false, collectionMethod: null, collectedAt: null, pendingMerch: 0,
}
const checkedIn = {
  success: true, message: 'Check-in successful', already_checked_in: false, merch: null,
  runner: { name: 'Abu Runner', bib: 'A001', shirt_size: 'M', remaining_qty: 9 },
}

const fetchMock = vi.fn()
const reply = (body: unknown, status = 200) => fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(body), { status }))
const calls = () => fetchMock.mock.calls.map(([url, init]) => [url, JSON.parse(init.body as string)])

beforeEach(() => {
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
})

describe('desktop scanner: BIB search', () => {
  const context = { eventId: 'evt-1' }
  const search = (bib: string) => {
    fireEvent.change(screen.getByLabelText('BIB number'), { target: { value: bib } })
    fireEvent.click(screen.getByRole('button', { name: 'Find runner by BIB' }))
  }

  it('shows the runner first and checks in only after staff confirm', async () => {
    const onCheckedIn = vi.fn()
    render(<RepcScanner context={context} bibSearch onCheckedIn={onCheckedIn} />)
    reply({ success: true, preview })
    search(' a001 ')

    const card = await screen.findByRole('region', { name: 'Check in Abu Runner' })
    await waitFor(() => expect(card).toHaveFocus())
    expect(calls()).toEqual([['/api/repc/preview', { bib_number: 'a001', event_id: 'evt-1' }]])
    expect(onCheckedIn).not.toHaveBeenCalled()

    reply(checkedIn)
    fireEvent.click(within(card).getByRole('button', { name: /Confirm check-in/ }))
    const status = await screen.findByRole('status')
    expect(status).toHaveTextContent('Check-in successful')
    expect(status).toHaveClass('text-success')
    expect(calls()[1]).toEqual(['/api/repc/check-in', { bib_number: 'A001', event_id: 'evt-1' }])
    expect(onCheckedIn).toHaveBeenCalledTimes(1)
    expect(screen.getByText(/BIB search/)).toBeInTheDocument()
  })

  it('lets staff cancel, or hand the kit to someone else', async () => {
    render(<RepcScanner context={context} bibSearch />)
    reply({ success: true, preview })
    search('A001')
    fireEvent.click(await screen.findByRole('button', { name: /Someone else is collecting/ }))
    expect(screen.getByRole('button', { name: 'Check in with representative' })).toBeInTheDocument()
    // a new search must not throw the form away
    fireEvent.change(screen.getByLabelText('BIB number'), { target: { value: 'B002' } })
    expect(screen.getByRole('button', { name: 'Find runner by BIB' })).toBeDisabled()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('takes the previous runner off screen when the next search fails', async () => {
    render(<RepcScanner context={context} bibSearch />)
    reply({ success: true, preview })
    search('A001')
    await screen.findByText(/BIB #A001/)

    reply({ success: false, message: 'No runner with BIB Z9 in this event' })
    search('Z9')
    expect(await screen.findByRole('status')).toHaveTextContent('No runner with BIB Z9 in this event')
    expect(screen.queryByRole('button', { name: /Confirm check-in/ })).not.toBeInTheDocument()
  })

  it('says so when the confirm fails, and lets staff try again', async () => {
    render(<RepcScanner context={context} bibSearch />)
    reply({ success: true, preview })
    search('A001')
    const confirm = await screen.findByRole('button', { name: /Confirm check-in/ })
    fetchMock.mockRejectedValueOnce(new TypeError('offline'))
    fireEvent.click(confirm)
    expect(await screen.findByRole('status')).toHaveTextContent('Network error. Please try again.')

    reply(checkedIn)
    fireEvent.click(screen.getByRole('button', { name: /Confirm check-in/ }))
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Check-in successful'))
  })

  it('shows a repeat check-in as a warning, not as a success', async () => {
    const onCheckedIn = vi.fn()
    render(<RepcScanner context={context} bibSearch onCheckedIn={onCheckedIn} />)
    reply({ success: true, preview })
    search('A001')
    // another booth got there between the search and the confirm
    reply({ ...checkedIn, message: 'Runner is already checked in', already_checked_in: true })
    fireEvent.click(await screen.findByRole('button', { name: /Confirm check-in/ }))

    const status = await screen.findByRole('status')
    expect(status).toHaveClass('text-warning')
    expect(status).not.toHaveClass('text-success')
    expect(onCheckedIn).not.toHaveBeenCalled()
  })

  it('only the control in use says it is checking', async () => {
    render(<RepcScanner context={context} bibSearch />)
    let finish!: (r: Response) => void
    fetchMock.mockReturnValueOnce(new Promise<Response>((resolve) => { finish = resolve }))
    search('A001')
    expect(await screen.findByText('Checking…')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Check in (proxy)' })).toBeDisabled()
    await act(async () => finish(new Response(JSON.stringify({ success: true, preview }))))
    expect(screen.queryByText('Checking…')).not.toBeInTheDocument()
  })

  describe('consent-code pickup while another runner is on screen', () => {
    const proxyResult = {
      ...checkedIn,
      runner: { name: 'Siti Absent', bib: 'B002', shirt_size: 'S', remaining_qty: 4 },
      collector: { name: 'Mei Collector' },
      merch: [],
    }
    const fillProxy = async () => {
      fireEvent.click(screen.getByRole('button', { name: /Scan collector QR/ }))
      await act(async () => { await camera.decode?.('collector-qr') })
      fireEvent.change(screen.getByPlaceholderText('Absent runner BIB number'), { target: { value: 'B002' } })
      fireEvent.change(screen.getByPlaceholderText('Enter consent code'), { target: { value: 'ABC123' } })
    }

    it('closes the open card, so the result and the merch to hand over are shown', async () => {
      render(<RepcScanner context={context} bibSearch />)
      await fillProxy()
      reply({ success: true, preview })
      search('A001')
      await screen.findByRole('button', { name: /Confirm check-in/ })

      reply({ ...proxyResult, merch: { collected: [{ orderNumber: 'MO-77', itemCount: 1 }], notPacked: [] } })
      fireEvent.click(screen.getByRole('button', { name: 'Check in (proxy)' }))
      const status = await screen.findByRole('status')
      expect(status).toHaveTextContent('collected by Mei Collector')
      expect(status).toHaveTextContent('MO-77')
      expect(screen.queryByRole('button', { name: /Confirm check-in/ })).not.toBeInTheDocument()
    })

    it('waits while a representative form is open, instead of hiding its result', async () => {
      render(<RepcScanner context={context} bibSearch />)
      await fillProxy()
      reply({ success: true, preview })
      search('A001')
      fireEvent.click(await screen.findByRole('button', { name: /Someone else is collecting/ }))

      expect(screen.getByRole('button', { name: 'Check in (proxy)' })).toBeDisabled()
      fireEvent.keyDown(screen.getByPlaceholderText('Enter consent code'), { key: 'Enter' })
      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(screen.getByRole('button', { name: 'Check in with representative' })).toBeInTheDocument()
    })
  })

  it('has no BIB search on part-timer links, and headings for each part', () => {
    render(<RepcScanner context={{ eventId: null, scannerToken: 't' }} />)
    expect(screen.queryByLabelText('BIB number')).not.toBeInTheDocument()
    expect(screen.getAllByRole('heading', { level: 2 }).map((el) => el.textContent)).toEqual([
      'QR scanner', 'Proxy collection', 'Recent check-ins',
    ])
  })
})

describe('phone scanner: typed bib', () => {
  const page = (event?: string) => (
    <Suspense fallback={null}><MobileScannerPage searchParams={Promise.resolve(event ? { event } : {})} /></Suspense>
  )
  const open = async () => {
    let view!: ReturnType<typeof render>
    await act(async () => {
      view = render(page('evt-1'))
    })
    await screen.findByText('KL Night Run')
    return view
  }
  /** The Scan tab in the bottom nav: same page, no ?event=, so the next race. */
  const tapScanTab = async (view: ReturnType<typeof render>) => {
    await act(async () => {
      view.rerender(page())
    })
    await screen.findByText('Penang Run')
  }
  const type = (bib: string) => {
    fireEvent.change(screen.getByLabelText('Bib number'), { target: { value: bib } })
    fireEvent.click(screen.getByRole('button', { name: 'Find' }))
  }

  it('asks before checking in, then checks in by bib', async () => {
    await open()
    reply({ success: true, preview })
    type('a001')
    const confirm = await screen.findByRole('button', { name: /Confirm check-in/ })
    expect(calls()).toEqual([['/api/repc/preview', { bib_number: 'a001', event_id: 'evt-1' }]])

    reply(checkedIn)
    fireEvent.click(confirm)
    await waitFor(() => expect(screen.getAllByText('Checked in').length).toBeGreaterThan(0))
    expect(calls()[1]).toEqual(['/api/repc/check-in', { bib_number: 'A001', event_id: 'evt-1' }])
  })

  it('never confirms a runner found in one event in another', async () => {
    const view = await open()
    reply({ success: true, preview })
    type('A001')
    await screen.findByRole('button', { name: /Confirm check-in/ })

    await tapScanTab(view)
    expect(screen.queryByRole('button', { name: /Confirm check-in/ })).not.toBeInTheDocument()

    // the scanner is free again: the same bib is looked up in the new event
    reply({ success: true, preview: { ...preview, runnerName: 'Other Runner' } })
    type('A001')
    await screen.findByText('Other Runner', { selector: 'p' })
    reply(checkedIn)
    fireEvent.click(screen.getByRole('button', { name: /Confirm check-in/ }))
    await waitFor(() => expect(calls()).toHaveLength(3))
    expect(calls().slice(1).map(([, body]) => body.event_id)).toEqual(['evt-2', 'evt-2'])
  })

  it('drops a lookup that finishes after the event changed', async () => {
    const view = await open()
    let finish!: (r: Response) => void
    fetchMock.mockReturnValueOnce(new Promise<Response>((resolve) => { finish = resolve }))
    type('A001')
    await tapScanTab(view)
    await act(async () => finish(new Response(JSON.stringify({ success: true, preview }))))

    expect(screen.queryByRole('button', { name: /Confirm check-in/ })).not.toBeInTheDocument()
    expect(toast.error).toHaveBeenCalledWith('The event changed. Find the runner again.')
  })

  it('keeps a representative form open while another bib is typed', async () => {
    await open()
    reply({ success: true, preview })
    type('A001')
    fireEvent.click(await screen.findByRole('button', { name: /Someone else is collecting/ }))
    fireEvent.change(screen.getByLabelText('Bib number'), { target: { value: 'B002' } })
    fireEvent.keyDown(screen.getByLabelText('Bib number'), { key: 'Enter' })
    expect(screen.getByRole('button', { name: 'Check in with representative' })).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})
