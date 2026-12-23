// Covers: Track 4 (migration 099) — verify-then-confirm card, representative
// form, part-timer link dialog and public scanner page; NFR12 readable errors.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { RepcPreview } from '@/lib/repc'

const toastMock = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast: toastMock }))
vi.mock('qrcode', () => ({ default: { toDataURL: vi.fn(async () => 'data:image/png;base64,QR') } }))

// The camera scanner itself is exercised in E2E; here only what it is given matters.
const scannerProps = vi.hoisted(() => ({ last: null as Record<string, unknown> | null }))
vi.mock('@/components/repc/repc-scanner', () => ({
  RepcScanner: (props: Record<string, unknown> & { children?: React.ReactNode }) => {
    scannerProps.last = props
    return <div data-testid="repc-scanner">{props.children}</div>
  },
}))

const { ScanConfirmCard } = await import('@/components/repc/scan-confirm-card')
const { RepresentativeForm } = await import('@/components/repc/representative-form')
const { ScannerLinksDialog } = await import('@/components/repc/scanner-links-dialog')
const { ScannerLinkClient } = await import('@/components/repc/scanner-link-client')

const preview: RepcPreview = {
  qrPayload: 'qr',
  runnerName: 'Abu Runner',
  bibNumber: 'A001',
  shirtSize: 'M',
  alreadyCheckedIn: false,
  collectionMethod: null,
  collectedAt: null,
  pendingMerch: 2,
}

const fetchMock = vi.fn()
beforeEach(() => {
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
  toastMock.success.mockReset()
  toastMock.error.mockReset()
  scannerProps.last = null
  window.sessionStorage.clear()
})
afterEach(() => {
  vi.useRealTimers()
})

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

describe('ScanConfirmCard', () => {
  it('shows the runner and lets staff confirm, hand to a representative, or cancel', () => {
    const onConfirm = vi.fn()
    const onRepresentative = vi.fn()
    const onCancel = vi.fn()
    render(<ScanConfirmCard preview={preview} onConfirm={onConfirm} onRepresentative={onRepresentative} onCancel={onCancel} />)

    expect(screen.getAllByText('Abu Runner').length).toBeGreaterThan(0)
    expect(screen.getByText('A001')).toBeInTheDocument()
    expect(screen.getByText('Shirt M')).toBeInTheDocument()
    expect(screen.getByText('Has 2 merch orders for pickup')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /Confirm check-in/ }))
    fireEvent.click(screen.getByRole('button', { name: /Someone else is collecting/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Cancel scan' }))
    expect(onConfirm).toHaveBeenCalledTimes(1)
    expect(onRepresentative).toHaveBeenCalledTimes(1)
    expect(onCancel).toHaveBeenCalledTimes(1)
  })

  it('offers no check-in for a kit that was already collected', () => {
    render(
      <ScanConfirmCard
        preview={{ ...preview, alreadyCheckedIn: true, collectionMethod: 'proxy_qr_proof', collectedAt: '2026-12-13T02:00:00Z' }}
        onConfirm={vi.fn()}
        onRepresentative={vi.fn()}
        onCancel={vi.fn()}
      />
    )
    expect(screen.getByText(/Already collected \(representative\)/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Confirm check-in/ })).not.toBeInTheDocument()
  })

  it('disables every action while busy', () => {
    render(<ScanConfirmCard preview={preview} busy onConfirm={vi.fn()} onRepresentative={vi.fn()} onCancel={vi.fn()} />)
    expect(screen.getByRole('button', { name: /Checking in/ })).toBeDisabled()
    expect(screen.getByRole('button', { name: /Someone else is collecting/ })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Cancel scan' })).toBeDisabled()
  })
})

describe('RepresentativeForm', () => {
  const photo = () => new File([new Uint8Array([0xff, 0xd8, 0xff])], 'p.jpg', { type: 'image/jpeg' })

  it('requires name, phone and both photos before submitting', async () => {
    const onSubmit = vi.fn()
    render(<RepresentativeForm preview={preview} onSubmit={onSubmit} onCancel={vi.fn()} />)

    fireEvent.click(screen.getByRole('button', { name: 'Check in with representative' }))
    expect(await screen.findByRole('alert')).toHaveTextContent("Enter the representative's full name.")

    fireEvent.change(screen.getByLabelText(/full name/), { target: { value: 'Ahmad Rep' } })
    fireEvent.change(screen.getByLabelText(/Phone number/), { target: { value: '013-777 8888' } })
    fireEvent.click(screen.getByRole('button', { name: 'Check in with representative' }))
    expect(await screen.findByRole('alert')).toHaveTextContent("Take a photo of the representative's face.")
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('submits the details with both photos', async () => {
    const onSubmit = vi.fn()
    render(<RepresentativeForm preview={preview} onSubmit={onSubmit} onCancel={vi.fn()} />)

    fireEvent.change(screen.getByLabelText(/full name/), { target: { value: 'Ahmad Rep' } })
    fireEvent.change(screen.getByLabelText(/Phone number/), { target: { value: '0137778888' } })
    fireEvent.change(screen.getByLabelText(/IC \/ passport/), { target: { value: '010101-14-5123' } })
    fireEvent.change(screen.getByLabelText("Representative's face"), { target: { files: [photo()] } })
    fireEvent.change(screen.getByLabelText('Front of IC'), { target: { files: [photo()] } })
    await waitFor(() => expect(screen.getAllByRole('button', { name: /Retake/ })).toHaveLength(2))

    fireEvent.click(screen.getByRole('button', { name: 'Check in with representative' }))
    expect(onSubmit).toHaveBeenCalledTimes(1)
    const [input, photos] = onSubmit.mock.calls[0]
    expect(input).toEqual({ name: 'Ahmad Rep', phone: '0137778888', icNumber: '010101-14-5123' })
    expect(photos.face).toBeInstanceOf(Blob)
    expect(photos.ic).toBeInstanceOf(Blob)
  })

  it('shows a server error passed back by the page', () => {
    render(<RepresentativeForm preview={preview} error="Could not store the photos. Try again." onSubmit={vi.fn()} onCancel={vi.fn()} />)
    expect(screen.getByRole('alert')).toHaveTextContent('Could not store the photos. Try again.')
  })
})

describe('ScannerLinksDialog', () => {
  const activeLink = {
    id: 'tok-1', label: 'Booth 1', expires_at: '2099-01-01T00:00:00Z', revoked_at: null,
    created_at: '2026-12-13T00:00:00Z', last_used_at: null, scan_count: 3,
  }

  it('lists links on open and revokes an active one', async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ links: [activeLink, { ...activeLink, id: 'tok-2', label: 'Old', revoked_at: '2026-12-13T01:00:00Z' }] }))
      .mockResolvedValueOnce(jsonResponse({ success: true }))
    render(<ScannerLinksDialog eventId="evt-1" eventName="KL Night Run" />)

    fireEvent.click(screen.getByRole('button', { name: /Share scanner link/ }))
    expect(await screen.findByText('Booth 1')).toBeInTheDocument()
    expect(fetchMock.mock.calls[0][0]).toBe('/api/repc/scanner-tokens?event_id=evt-1')
    expect(screen.getByText('Revoked')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Revoke Old' })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Revoke Booth 1' }))
    await waitFor(() => expect(toastMock.success).toHaveBeenCalled())
    expect(fetchMock.mock.calls[1][0]).toBe('/api/repc/scanner-tokens/tok-1/revoke')
    expect(screen.queryByRole('button', { name: 'Revoke Booth 1' })).not.toBeInTheDocument()
  })

  it('creates a link and shows its URL once with a QR code', async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ links: [] }))
      .mockResolvedValueOnce(jsonResponse({ link: { ...activeLink, id: 'tok-9', label: 'Booth 2', scan_count: 0 }, url: 'https://app.test/repc/scan/abc' }, 201))
    render(<ScannerLinksDialog eventId="evt-1" />)

    fireEvent.click(screen.getByRole('button', { name: /Share scanner link/ }))
    expect(await screen.findByText('No scanner links yet.')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Link name'), { target: { value: ' Booth 2 ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create link' }))

    expect(await screen.findByLabelText('Scanner link URL')).toHaveValue('https://app.test/repc/scan/abc')
    expect(screen.getByAltText('QR code of the scanner link')).toHaveAttribute('src', 'data:image/png;base64,QR')
    expect(JSON.parse(fetchMock.mock.calls[1][1].body as string)).toEqual({ event_id: 'evt-1', label: 'Booth 2', hours: 12 })
  })

  it('needs a name and reports server refusals', async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ links: [] }))
      .mockResolvedValueOnce(jsonResponse({ error: 'This event already has 20 active scanner links. Revoke one first.' }, 400))
    render(<ScannerLinksDialog eventId="evt-1" />)
    fireEvent.click(screen.getByRole('button', { name: /Share scanner link/ }))
    await screen.findByText('No scanner links yet.')

    fireEvent.click(screen.getByRole('button', { name: 'Create link' }))
    expect(toastMock.error).toHaveBeenCalledWith(expect.stringContaining('Give the link a name'))
    expect(fetchMock).toHaveBeenCalledTimes(1)

    fireEvent.change(screen.getByLabelText('Link name'), { target: { value: 'Booth 3' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create link' }))
    await waitFor(() => expect(toastMock.error).toHaveBeenLastCalledWith(expect.stringContaining('20 active')))
  })
})

describe('ScannerLinkClient (public part-timer page)', () => {
  const TOKEN = 'c'.repeat(43)
  const valid = {
    link_status: 'valid',
    event: { id: 'evt-1', name: 'KL Night Run', date: '2026-12-31' },
    label: 'Booth 2',
    expires_at: new Date(Date.now() + 3 * 3_600_000 + 5 * 60_000).toISOString(),
    shirt_stock: [{ size: 'M', remaining: 9 }],
  }

  it('opens the scanner for a valid link and sends the token header, never a session', async () => {
    fetchMock.mockResolvedValue(jsonResponse(valid))
    render(<ScannerLinkClient token={TOKEN} />)

    expect(await screen.findByRole('heading', { level: 1, name: 'KL Night Run' })).toBeInTheDocument()
    expect(screen.getByText(/Link expires in 3h/)).toBeInTheDocument()
    expect(screen.getByRole('listitem')).toHaveTextContent('M: 9')
    expect(fetchMock.mock.calls[0][0]).toBe('/api/repc/scanner-session')
    expect(fetchMock.mock.calls[0][1].headers).toEqual({ 'x-scanner-token': TOKEN })
    expect(scannerProps.last?.context).toEqual({ eventId: null, scannerToken: TOKEN, staffName: null })
    expect(scannerProps.last?.bibSearch).toBeUndefined()
  })

  it('passes the staff name to every scan and remembers it for this tab', async () => {
    fetchMock.mockResolvedValue(jsonResponse(valid))
    render(<ScannerLinkClient token={TOKEN} />)
    fireEvent.change(await screen.findByLabelText(/Your name/), { target: { value: 'Siti ' } })
    expect(scannerProps.last?.context).toEqual({ eventId: null, scannerToken: TOKEN, staffName: 'Siti' })
    expect(window.sessionStorage.getItem('pelikat:repc-staff-name')).toBe('Siti ')
  })

  it.each([
    ['revoked', 'This scanner link was revoked'],
    ['expired', 'This scanner link has expired'],
    ['invalid', 'This scanner link is not valid'],
    ['unavailable', 'This scanner link is no longer available'],
  ])('locks the page for a %s link', async (status, title) => {
    fetchMock.mockResolvedValue(jsonResponse({ link_status: status, message: 'Ask the organizer for a new link.' }, 401))
    render(<ScannerLinkClient token={TOKEN} />)
    expect(await screen.findByText(title)).toBeInTheDocument()
    expect(screen.queryByTestId('repc-scanner')).not.toBeInTheDocument()
  })

  it('locks when the scanner reports the link was lost mid-shift', async () => {
    fetchMock.mockResolvedValue(jsonResponse(valid))
    render(<ScannerLinkClient token={TOKEN} />)
    await screen.findByTestId('repc-scanner')
    act(() => {
      ;(scannerProps.last?.onLinkLost as (s: string, m: string) => void)('revoked', 'The organizer revoked this link.')
    })
    expect(screen.getByText('This scanner link was revoked')).toBeInTheDocument()
    expect(screen.getByText('The organizer revoked this link.')).toBeInTheDocument()
  })

  it('keeps scanning through a network drop after the first load, and re-checks every minute', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    fetchMock.mockResolvedValueOnce(jsonResponse(valid)).mockRejectedValueOnce(new TypeError('offline'))
    render(<ScannerLinkClient token={TOKEN} />)
    await screen.findByTestId('repc-scanner')

    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000)
    })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(screen.getByTestId('repc-scanner')).toBeInTheDocument()

    fetchMock.mockResolvedValueOnce(jsonResponse({ link_status: 'revoked' }, 401))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000)
    })
    expect(screen.getByText('This scanner link was revoked')).toBeInTheDocument()
  })

  it('explains a first-load failure', async () => {
    fetchMock.mockRejectedValue(new TypeError('offline'))
    render(<ScannerLinkClient token={TOKEN} />)
    expect(await screen.findByText("Couldn't open the scanner")).toBeInTheDocument()
  })
})
