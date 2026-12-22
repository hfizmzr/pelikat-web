import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { ArrowLeft } from 'lucide-react'
import { createClient } from '@/lib/supabase/server'
import { getUserRole } from '@/lib/auth/requireRole'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { PhotoUploader } from '@/components/events/photo-uploader'
import { PhotoBatchList } from '@/components/events/photo-batch-list'
import { PhotoPricingPanel } from '@/components/events/photo-pricing-panel'
import { PHOTO_BATCH_COLUMNS, RECENT_PHOTO_BATCH_LIMIT, type PhotoBatch } from '@/lib/photo-batches'
import { loadPhotoPricing } from '@/lib/photo-pricing-server'
import { eventPageUrl, type PhotoOwnerType } from '@/lib/photos'

export const metadata: Metadata = {
  title: 'Event photos - Pelikat admin',
  description: 'Upload Pelikat-owned race photos and set their HD prices',
}

type OwnerCount = { owner_type: PhotoOwnerType; watermark_status: 'pending' | 'ready' | 'failed' }

const OWNER_ROWS: { type: PhotoOwnerType; label: string }[] = [
  { type: 'pelikat', label: 'Pelikat' },
  { type: 'organizer', label: 'Organizer' },
  { type: 'third_party', label: 'Third-party' },
]

// Track 5 (FR-77/78): Pelikat's own photographers upload here; the photos
// are filed under the event's organizer but sold in the Pelikat pool.
export default async function AdminEventPhotosPage({ params }: { params: Promise<{ id: string }> }) {
  const [{ id }, supabase] = await Promise.all([params, createClient()])

  // The admin layout guard runs on the client; check here too.
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) redirect('/login')
  if (getUserRole(user) !== 'admin') redirect('/')

  const { data: event } = await supabase
    .from('events')
    .select('id, name, event_type, organizer_id, slug, organizers:organizer_id (name)')
    .eq('id', id)
    .maybeSingle()
  if (!event) notFound()

  const [{ data: batches }, { data: photoRows }, pricing] = await Promise.all([
    supabase
      .from('photo_batches')
      .select(PHOTO_BATCH_COLUMNS)
      .eq('event_id', id)
      .order('created_at', { ascending: false })
      .limit(RECENT_PHOTO_BATCH_LIMIT),
    supabase.from('event_photos').select('owner_type, watermark_status').eq('event_id', id).limit(10000),
    loadPhotoPricing(supabase, id, 'pelikat'),
  ])

  const counts = OWNER_ROWS.map(({ type, label }) => {
    const rows = ((photoRows ?? []) as OwnerCount[]).filter((row) => row.owner_type === type)
    return {
      label,
      total: rows.length,
      ready: rows.filter((row) => row.watermark_status === 'ready').length,
      failed: rows.filter((row) => row.watermark_status === 'failed').length,
    }
  })
  // PostgREST types the to-one embed as an array; it is one row at runtime.
  const embedded = (event as unknown as { organizers?: { name: string | null } | { name: string | null }[] | null })
    .organizers
  const organizerName = (Array.isArray(embedded) ? embedded[0]?.name : embedded?.name) ?? 'the organizer'
  const isVirtual = event.event_type === 'virtual'

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <Button asChild variant="ghost" size="sm">
          <Link href="/admin/settings">
            <ArrowLeft className="mr-1 h-4 w-4" /> Commissions
          </Link>
        </Button>
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{event.name}</h1>
          <p className="text-sm text-muted-foreground">Pelikat photos · organized by {organizerName}</p>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        {counts.map((row) => (
          <div key={row.label} className="rounded-xl border border-border bg-card p-5">
            <p className="text-[13px] text-muted-foreground">{row.label} photos</p>
            <p className="mt-2 text-[28px] leading-none font-medium tabular-nums">{row.total}</p>
            <p className="mt-2 text-xs text-muted-foreground">
              {row.ready} watermarked{row.failed > 0 ? ` · ${row.failed} failed` : ''}
            </p>
          </div>
        ))}
      </div>

      {isVirtual ? (
        <Card>
          <CardContent className="py-6 text-sm text-muted-foreground">
            Virtual events have no race photos.
          </CardContent>
        </Card>
      ) : (
        <>
          <Card>
            <CardHeader>
              <CardTitle>Upload photos</CardTitle>
              <CardDescription>
                Pelikat-owned photos are watermarked “Pelikat” and sold in the Pelikat pool below; the
                organizer gets no share. They appear in the organizer’s photo manager for bib review.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <PhotoUploader
                eventId={event.id}
                ownerChoices={['pelikat', 'third_party']}
                eventPageUrl={eventPageUrl(event.slug)}
              />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Processing batches</CardTitle>
              <CardDescription>All batches for this event, whoever uploaded them.</CardDescription>
            </CardHeader>
            <CardContent>
              <PhotoBatchList eventId={event.id} initialBatches={(batches ?? []) as PhotoBatch[]} />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>HD prices · Pelikat photos</CardTitle>
              <CardDescription>
                What runners pay for the full-resolution Pelikat photos of this event. The organizer sets
                prices for their own photos separately.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <PhotoPricingPanel
                eventId={event.id}
                seller="pelikat"
                initial={pricing.initial}
                feePct={pricing.feePct}
                loadError={pricing.loadError}
              />
            </CardContent>
          </Card>
        </>
      )}
    </div>
  )
}
