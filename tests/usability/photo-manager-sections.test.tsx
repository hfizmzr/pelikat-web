// Covers: FR-20, FR-21 (UC05) — review, gallery and rejected sections of the organizer photo manager

import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, within } from '@testing-library/react'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), back: vi.fn() }),
}))
vi.mock('@/components/events/actions', () => ({
  addManualPhotoTag: vi.fn(),
  confirmReviewPhoto: vi.fn(),
  discardReviewPhoto: vi.fn(),
  movePhotoTagToReview: vi.fn(),
  restoreRejectedPhoto: vi.fn(),
}))
vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn() }))

import { PhotoGallerySection } from '@/components/events/photo-gallery-section'
import { PhotoPagination } from '@/components/events/photo-manager-parts'
import { PhotoRejectedSection } from '@/components/events/photo-rejected-section'
import { PhotoReviewSection } from '@/components/events/photo-review-section'
import type { PhotoGroup, PhotoManagerPosition, PhotoWithUrl } from '@/lib/photo-manager'

const position: PhotoManagerPosition = { eventId: 'evt-1', reviewPage: 2, galleryPage: 3, rejectedPage: 1, batchId: 'b9' }

const tag = (id: string, over: Partial<PhotoWithUrl> = {}): PhotoWithUrl => ({
  id,
  storage_path: `u/evt-1/b9/${id}.jpg`,
  bib_number: 'A001',
  confidence: 0.97,
  status: 'review',
  registration_id: null,
  runner_id: null,
  reviewed_at: null,
  fileName: `${id}.jpg`,
  url: null,
  ownerType: 'organizer',
  ownerName: null,
  registration: null,
  runner: null,
  ...over,
})
const group = (tags: PhotoWithUrl[]): PhotoGroup => ({
  ...tags[0],
  tags,
  tagCount: tags.length,
  bibNumbers: tags.flatMap((t) => t.bib_number ?? []),
})

afterEach(cleanup)

describe('PhotoPagination', () => {
  const links = () => screen.getAllByRole('link').map((a) => a.getAttribute('href'))

  it('moves only its own tab and keeps the batch filter', () => {
    render(<PhotoPagination position={position} tab="review" page={2} total={60} pageSize={24} />)
    expect(screen.getByText('Showing 25 to 48 of 60')).toBeInTheDocument()
    expect(links()).toEqual([
      '/organizer/events/evt-1/photos?tab=review&batchId=b9&galleryPage=3#photos',
      '/organizer/events/evt-1/photos?tab=review&batchId=b9&reviewPage=3&galleryPage=3#photos',
    ])
  })

  it('has no next link on the last page, and is hidden when one page is enough', () => {
    render(<PhotoPagination position={position} tab="review" page={3} total={60} pageSize={24} />)
    expect(links()).toHaveLength(1)
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled()
    cleanup()
    const { container } = render(<PhotoPagination position={position} tab="review" page={1} total={24} pageSize={24} />)
    expect(container).toBeEmptyDOMElement()
  })
})

describe('photo sections', () => {
  it('review: a bib someone sent back says so instead of "no match"', () => {
    const photo = group([tag('t1', { reviewed_at: '2026-12-29T01:00:00Z' })])
    render(<PhotoReviewSection photos={[photo]} total={1} position={position} />)
    expect(screen.getAllByText('Sent back for review').length).toBeGreaterThan(0)
    expect(screen.queryByText('No registration match found')).not.toBeInTheDocument()
  })

  it('review: a restored tag with no bib read is still "no match"', () => {
    const photo = group([tag('t1', { bib_number: null, reviewed_at: '2026-12-29T01:00:00Z' })])
    render(<PhotoReviewSection photos={[photo]} total={1} position={position} />)
    expect(screen.queryByText('Sent back for review')).not.toBeInTheDocument()
    expect(screen.getAllByText('No registration match found').length).toBeGreaterThan(0)
  })

  it('review: only bibs still waiting get the confirm and reject buttons', () => {
    const photo = group([
      tag('t1'),
      tag('t2', { bib_number: 'B002', status: 'confirmed', runner: { id: 'r', full_name: 'Aisyah Karim' } }),
    ])
    render(<PhotoReviewSection photos={[photo]} total={1} position={position} />)
    const [waiting, done] = within(screen.getByRole('list', { name: 'Detected BIBs' })).getAllByRole('listitem')
    expect(within(waiting).getByLabelText('Confirm or correct BIB')).toHaveValue('A001')
    expect(within(waiting).getByText('No registration match found')).toBeInTheDocument()
    expect(within(waiting).getByText('97% sure')).toBeInTheDocument()
    expect(within(done).getByText('Aisyah Karim')).toBeInTheDocument()
    expect(within(done).getByText('Confirmed')).toBeInTheDocument()
    expect(within(done).queryByRole('button')).toBeNull()
  })

  it('gallery: shows how sure the detector was only for bibs nobody checked', () => {
    render(
      <PhotoGallerySection
        photos={[tag('t1', { status: 'auto' }), tag('t2', { status: 'confirmed', confidence: 0 })]}
        total={2}
        position={position}
      />
    )
    expect(screen.getByText('97% sure')).toBeInTheDocument()
    expect(screen.queryByText('0% sure')).toBeNull()
    expect(screen.getAllByRole('button', { name: 'Correct tag' })).toHaveLength(2)
  })

  it('rejected: lists every rejected bib of the photo with one restore button', () => {
    const photo = group([tag('t1', { status: 'discarded' }), tag('t2', { status: 'discarded', bib_number: 'B002' })])
    render(<PhotoRejectedSection photos={[photo]} total={2} position={position} />)
    expect(screen.getByText('A001, B002')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Restore to review' })).toBeInTheDocument()
  })
})
