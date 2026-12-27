// Covers: FR-55, FR-57–FR-58, FR-76/78/79 — runner photo viewer

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'

/**
 * The gallery grid shows only photos. Tapping one opens the viewer (?photo=N),
 * which shows that photo whole with everything a runner can do with it below.
 */

const h = vi.hoisted(() => ({ query: '' }))

vi.mock('server-only', () => ({}))
vi.mock('@/components/events/actions', () => ({ requestRunnerPhotoReview: vi.fn() }))
vi.mock('@/components/events/photo-actions', () => ({
  cancelPhotoPurchase: vi.fn(),
  createPhotoCheckout: vi.fn(),
  getPhotoPurchaseStatus: vi.fn(),
  redeemPhotoCredits: vi.fn(),
  resumePhotoCheckout: vi.fn(),
}))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), back: vi.fn() }),
  useSearchParams: () => new URLSearchParams(h.query),
}))

import { RunnerPhotoGallery, type GalleryData, type GalleryPhoto } from '@/components/events/runner-photo-gallery'

const photo = (id: string, over: Partial<GalleryPhoto> = {}): GalleryPhoto => ({
  photo_id: id,
  tag_id: `tag-${id}`,
  bib_number: 'A001',
  confidence: 0,
  owner_type: 'organizer',
  owner_name: 'Larian KL',
  contact_url: null,
  contact_note: null,
  unlocked: false,
  url: `https://signed/${id}.jpg`,
  ...over,
})

const data = (over: Partial<GalleryData> = {}): GalleryData => ({
  photos: [
    photo('p1', { contact_url: 'https://larian.example' }),
    photo('p2', { unlocked: true }),
    photo('p3', { owner_type: 'third_party', owner_name: 'Snap Studio', contact_url: 'https://wa.me/60123' }),
    photo('p4', { owner_type: 'pelikat', owner_name: 'Pelikat' }),
  ],
  pricing: { organizer: 5 },
  bundles: [],
  credits: [],
  all_packs: [],
  ...over,
})

const gallery = (over?: Partial<GalleryData>) => (
  <RunnerPhotoGallery eventId="evt-1" bibNumber="A001" data={data(over)} returnedPurchaseId={null} />
)
/** The viewer as it opens from the URL, e.g. ?photo=2. */
const openAt = (number: number, over?: Partial<GalleryData>) => {
  h.query = `photo=${number}`
  return render(gallery(over))
}

beforeEach(() => {
  cleanup()
  h.query = ''
  window.history.replaceState(null, '', '/runner/events/evt-1/gallery')
  window.matchMedia = vi.fn().mockReturnValue({ matches: false }) as never
  Element.prototype.scrollTo = vi.fn() as never
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { value: 400, configurable: true })
})

describe('opening and closing', () => {
  it('a tap opens the photo as a new history entry, keeping the rest of the URL', () => {
    h.query = 'purchase=abc'
    const push = vi.spyOn(window.history, 'pushState')
    render(gallery())
    expect(screen.queryByRole('dialog')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'View photo 3 of 4, Snap Studio' }))
    expect(push).toHaveBeenCalledWith(null, '', '?purchase=abc&photo=3')
    push.mockRestore()
  })

  it('strips a mismatched photoEvent when opening a photo in an unscoped gallery', () => {
    h.query = 'purchase=abc&photoEvent=other-evt'
    const push = vi.spyOn(window.history, 'pushState')
    try {
      render(gallery())
      fireEvent.click(screen.getByRole('button', { name: /View photo 2 of 4/ }))
      expect(push).toHaveBeenCalledWith(null, '', '?purchase=abc&photo=2')
    } finally {
      push.mockRestore()
    }
  })

  it('Close goes back when the viewer was opened here, and never leaves the page otherwise', () => {
    const back = vi.spyOn(window.history, 'back').mockImplementation(() => {})
    const { rerender } = render(gallery())
    fireEvent.click(screen.getByRole('button', { name: /View photo 1/ }))
    h.query = 'photo=1'
    rerender(gallery())
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(back).toHaveBeenCalledTimes(1)

    cleanup()
    window.history.replaceState(null, '', '?photo=2')
    openAt(2)
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(back).toHaveBeenCalledTimes(1)
    expect(window.location.search).toBe('')
    back.mockRestore()
  })

  it.each(['0', '-1', 'x', '1.5'])('ignores ?photo=%s', (value) => {
    h.query = `photo=${value}`
    render(gallery())
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('a number past the end opens the last photo', () => {
    openAt(99)
    expect(screen.getByText('4 of 4')).toBeInTheDocument()
  })
})

describe('what each photo offers', () => {
  it('a photo for sale: unlock, the organizer link, save, share and report', () => {
    openAt(1)
    expect(screen.getByRole('button', { name: 'Unlock HD' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Visit Larian KL/ })).toHaveAttribute('href', 'https://larian.example')
    for (const title of ['Download photo', 'Share photo', 'Not me? Send back to organizer review']) {
      expect(screen.getByTitle(title)).toBeEnabled()
    }
    expect(screen.queryByText('0%')).toBeNull()
  })

  it('a bought photo: the HD download', () => {
    openAt(2)
    expect(screen.getByRole('link', { name: 'Download HD' })).toHaveAttribute('href', '/api/photos/p2/hd')
    expect(screen.queryByRole('button', { name: 'Unlock HD' })).toBeNull()
    expect(screen.queryByRole('link', { name: /Visit/ })).toBeNull()
  })

  it("a photographer's photo: their contact opens over the viewer", async () => {
    openAt(3)
    fireEvent.click(screen.getByRole('button', { name: 'Original from Snap Studio' }))
    expect(await screen.findByRole('link', { name: /Snap Studio/ })).toHaveAttribute('href', 'https://wa.me/60123')
  })

  it('a photo not for sale: only save, share and report', () => {
    openAt(4)
    expect(screen.queryByRole('button', { name: 'Unlock HD' })).toBeNull()
    expect(screen.getByTitle('Download photo')).toBeEnabled()
  })
})

describe('moving between photos', () => {
  const track = () => screen.getByRole('group', { name: 'Photos' })
  const swipeTo = (index: number) => {
    track().scrollLeft = index * 400
    fireEvent.scroll(track())
  }

  it('opens scrolled to the photo that was tapped, so picture and buttons match', () => {
    openAt(3)
    expect(track().scrollLeft).toBe(800)
    expect(screen.getByText('3 of 4')).toBeInTheDocument()
  })

  it('the buttons follow the photo on screen', () => {
    openAt(1)
    act(() => swipeTo(1))
    expect(screen.getByText('2 of 4')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Download HD' })).toBeInTheDocument()
  })

  it.each([
    ['before the first', 1, -260, '1 of 4'],
    ['after the last', 4, 1460, '4 of 4'],
  ])('survives being pulled far past the edge, %s photo', (_, start, scrollLeft, expected) => {
    openAt(start)
    Object.defineProperty(track(), 'scrollLeft', { value: scrollLeft, configurable: true })
    fireEvent.scroll(track())
    expect(screen.getByText(expected)).toBeInTheDocument()
  })

  it('next, previous and the arrow keys scroll one photo and stop at the ends', () => {
    openAt(1)
    const scrollTo = vi.mocked(Element.prototype.scrollTo)
    fireEvent.click(screen.getByRole('button', { name: 'Previous photo' }))
    expect(scrollTo).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Next photo' }))
    expect(scrollTo).toHaveBeenLastCalledWith({ left: 400, behavior: 'smooth' })
    fireEvent.keyDown(screen.getByRole('button', { name: 'Close' }), { key: 'ArrowRight' })
    expect(scrollTo).toHaveBeenCalledTimes(2)
  })

  it('tapping the photo hides the bars, tapping again brings them back', () => {
    openAt(1)
    fireEvent.click(track())
    expect(screen.queryByRole('button', { name: 'Unlock HD' })).toBeNull()
    fireEvent.click(track())
    expect(screen.getByRole('button', { name: 'Unlock HD' })).toBeInTheDocument()
  })

  it('stays on a real photo when the last one is reported away', () => {
    const { rerender } = openAt(4)
    rerender(gallery({ photos: data().photos.slice(0, 3) }))
    expect(screen.getByText('3 of 3')).toBeInTheDocument()
  })
})

describe('selecting several photos', () => {
  it('a tap selects instead of opening, and photos not for sale are disabled', () => {
    const push = vi.spyOn(window.history, 'pushState')
    render(gallery())
    fireEvent.click(screen.getByRole('button', { name: 'Select' }))
    const first = screen.getByRole('button', { name: /Select photo 1/ })
    fireEvent.click(first)
    expect(first).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByText('1 selected')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Select photo 3/ })).toBeDisabled()
    expect(push).not.toHaveBeenCalled()
    push.mockRestore()
  })
})
