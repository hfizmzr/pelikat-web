// Covers: FR-65 (badge/e-certificate share affordance) — BadgeCertificateButton

/**
 * FR-65: share the generated badge certificate PNG directly so recipients
 * can view it without logging in (unlike /runner/badges).
 * - Web Share API with `files` when supported
 * - AbortError from user cancelling share sheet does not trigger a download
 * - PNG download fallback when Web Share files isn't supported
 * - 24h signed-URL clipboard fallback when fetching the PNG blob fails
 * - Graceful error feedback when certificate generation or fallbacks fail
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react'
import { BadgeCertificateButton } from '@/components/gamification/certificate-download'

const { generateBadgeCertificateMock } = vi.hoisted(() => ({
  generateBadgeCertificateMock: vi.fn(),
}))

vi.mock('@/lib/actions/cert', () => ({
  generateBadgeCertificate: generateBadgeCertificateMock,
}))

const BADGE = {
  runnerId: 'runner-1',
  badgeKey: 'early_bird',
  eventId: null,
  badgeName: 'Early Bird',
}

const CERT_URL = 'https://storage.example/certificates/certs/runner-1_early_bird.png?token=abc'

function stubNavigatorApis({
  share,
  canShare,
  clipboard,
}: {
  share?: unknown
  canShare?: unknown
  clipboard?: unknown
}) {
  Object.defineProperty(navigator, 'share', { value: share, configurable: true })
  Object.defineProperty(navigator, 'canShare', { value: canShare, configurable: true })
  Object.defineProperty(navigator, 'clipboard', { value: clipboard, configurable: true })
}

beforeEach(() => {
  generateBadgeCertificateMock.mockResolvedValue(CERT_URL)
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue({
      ok: true,
      blob: () => Promise.resolve(new Blob(['png-bytes'], { type: 'image/png' })),
    }),
  )
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  stubNavigatorApis({ share: undefined, canShare: undefined, clipboard: undefined })
})

describe('BadgeCertificateButton share affordance (FR-65)', () => {
  it('shares the generated certificate PNG via Web Share files without touching clipboard', async () => {
    const share = vi.fn().mockResolvedValue(undefined)
    const canShare = vi.fn().mockReturnValue(true)
    const writeText = vi.fn().mockResolvedValue(undefined)
    stubNavigatorApis({ share, canShare, clipboard: { writeText } })

    render(<BadgeCertificateButton badge={BADGE} />)
    fireEvent.click(screen.getByRole('button', { name: /share/i }))

    await waitFor(() => expect(share).toHaveBeenCalledTimes(1))
    expect(generateBadgeCertificateMock).toHaveBeenCalledWith(BADGE)
    const payload = share.mock.calls[0][0]
    expect(payload.title).toBe('Early Bird - Pelikat')
    expect(payload.text).toBe('I earned the Early Bird badge on Pelikat')
    expect(payload.url).toBeUndefined()
    expect(payload.files).toHaveLength(1)
    expect(payload.files[0]).toBeInstanceOf(File)
    expect(payload.files[0].name).toBe('pelikat-early-bird-certificate.png')
    expect(writeText).not.toHaveBeenCalled()
  })

  it('does not download or show an error when the user cancels the share sheet', async () => {
    const abortErr = Object.assign(new Error('Cancelled'), { name: 'AbortError' })
    const share = vi.fn().mockRejectedValue(abortErr)
    const canShare = vi.fn().mockReturnValue(true)
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    stubNavigatorApis({ share, canShare, clipboard: undefined })

    render(<BadgeCertificateButton badge={BADGE} />)
    fireEvent.click(screen.getByRole('button', { name: /share/i }))

    await waitFor(() => expect(share).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(screen.getByRole('button', { name: /^share$/i })).toBeTruthy())
    expect(clickSpy).not.toHaveBeenCalled()
  })

  it('downloads the certificate PNG when navigator.share rejects with a non-AbortError (e.g. DataError / NotAllowedError)', async () => {
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    const createObjectURL = vi.fn().mockReturnValue('blob:mock-cert')
    const revokeObjectURL = vi.fn()
    Object.defineProperty(URL, 'createObjectURL', { value: createObjectURL, configurable: true })
    Object.defineProperty(URL, 'revokeObjectURL', { value: revokeObjectURL, configurable: true })
    const shareErr = { name: 'DataError', message: 'Share failed' }
    const share = vi.fn().mockRejectedValue(shareErr)
    const canShare = vi.fn().mockReturnValue(true)
    stubNavigatorApis({ share, canShare, clipboard: undefined })

    render(<BadgeCertificateButton badge={BADGE} />)
    fireEvent.click(screen.getByRole('button', { name: /share/i }))

    await waitFor(() => expect(clickSpy).toHaveBeenCalledTimes(1))
    expect(screen.getByRole('button', { name: /image saved to share/i })).toBeTruthy()
  })

  it('downloads the certificate PNG when Web Share files is unsupported', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
      const createObjectURL = vi.fn().mockReturnValue('blob:mock-cert')
      const revokeObjectURL = vi.fn()
      Object.defineProperty(URL, 'createObjectURL', { value: createObjectURL, configurable: true })
      Object.defineProperty(URL, 'revokeObjectURL', { value: revokeObjectURL, configurable: true })
      stubNavigatorApis({ share: undefined, canShare: undefined, clipboard: undefined })

      render(<BadgeCertificateButton badge={BADGE} />)
      fireEvent.click(screen.getByRole('button', { name: /share/i }))

      await waitFor(() => expect(clickSpy).toHaveBeenCalledTimes(1))
      expect(createObjectURL).toHaveBeenCalledTimes(1)
      expect(revokeObjectURL).not.toHaveBeenCalled()
      vi.advanceTimersByTime(1000)
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:mock-cert')
      expect(screen.getByRole('button', { name: /image saved to share/i })).toBeTruthy()
    } finally {
      vi.useRealTimers()
    }
  })

  it('copies the 24h signed certificate URL (not /runner/badges) when PNG fetch fails', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('CORS blocked')))
    const writeText = vi.fn().mockResolvedValue(undefined)
    stubNavigatorApis({ share: undefined, canShare: undefined, clipboard: { writeText } })

    render(<BadgeCertificateButton badge={BADGE} />)
    fireEvent.click(screen.getByRole('button', { name: /share/i }))

    await waitFor(() => expect(writeText).toHaveBeenCalledWith(CERT_URL))
    expect(screen.getByRole('button', { name: /link copied \(24h\)/i })).toBeTruthy()
  })

  it('shows feedback without crashing when generation fails', async () => {
    generateBadgeCertificateMock.mockRejectedValue(new Error('Service down'))
    stubNavigatorApis({ share: undefined, canShare: undefined, clipboard: undefined })

    render(<BadgeCertificateButton badge={BADGE} />)
    fireEvent.click(screen.getByRole('button', { name: /share/i }))

    await waitFor(() => expect(screen.getByRole('button', { name: /could not share/i })).toBeTruthy())
    expect(screen.getByRole('button', { name: /download certificate/i })).toBeTruthy()
  })
})
