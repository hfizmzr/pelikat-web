import { createClient } from '@/lib/supabase/server'
import { EmptyState } from '@/components/app/empty-state'
import { PageHeader } from '@/components/app/page-header'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { StatusTag } from '@/components/ui/status-tag'
import { Tag } from 'lucide-react'
import { notFound } from 'next/navigation'
import { AddCategoryDialog } from '@/components/events/add-category-dialog'
import { CategoryCardActions } from '@/components/events/category-card-actions'
import type { Metadata } from 'next'

export const metadata: Metadata = {
  title: 'Race categories - Pelikat',
  description: 'Manage race categories for this event',
}

export default async function OrganizerEventCategoriesPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const [{ id }, supabase] = await Promise.all([
    params,
    createClient(),
  ])

  const [{ data: event }, defaultSettingRes] = await Promise.all([
    supabase
      .from('events')
      .select('id, name, platform_fee_pct')
      .eq('id', id)
      .single(),
    supabase
      .from('platform_settings')
      .select('value')
      .eq('key', 'default_registration_fee_pct')
      .maybeSingle(),
  ])

  if (!event) {
    notFound()
  }

  const defaultRegPct = Number(
    (defaultSettingRes?.data as { value?: unknown } | null)?.value ?? 5,
  )
  const eventFeePct = (event as { platform_fee_pct?: number | null }).platform_fee_pct
  const eventEffectivePct = eventFeePct != null ? Number(eventFeePct) : defaultRegPct

  const { data: categories, error: categoriesError } = await supabase
    .from('race_categories')
    .select('*')
    .eq('event_id', id)
    .order('name', { ascending: true })

  if (categoriesError) {
    console.error('[categories] Supabase error:', categoriesError.message)
  }

  return (
    <div className="mx-auto flex w-full max-w-[1440px] flex-col gap-5 px-4 pt-2 pb-8 sm:px-6">
      <PageHeader
        back={{ href: `/organizer/events/${id}`, label: `Back to ${event.name}` }}
        title="Race categories"
        description={`Manage categories for ${event.name}`}
        actions={<AddCategoryDialog eventId={id} />}
      />

      {categories && categories.length > 0 ? (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,300px),1fr))] gap-3">
          {categories.map((category) => {
            const ownFeePct = (category as { platform_fee_pct?: number | null }).platform_fee_pct
            return (
              <Card key={category.id} className="gap-4 pt-5 pb-5">
                <CardHeader className="flex items-start justify-between gap-3 px-5">
                  <div className="min-w-0">
                    <CardTitle className="text-lg leading-snug wrap-break-word">{category.name}</CardTitle>
                    <CardDescription className="mt-0.5">
                      {category.gender || 'Open'} · {category.min_age == null && category.max_age == null ? 'All ages' : category.max_age == null ? `Ages ${category.min_age} and over` : `Ages ${category.min_age ?? 0} to ${category.max_age}`}
                    </CardDescription>
                  </div>
                  <StatusTag tone="primary" icon={Tag}>{category.bib_prefix || '—'}</StatusTag>
                </CardHeader>
                <CardContent className="flex flex-1 flex-col px-5">
                  <dl className="mb-4 rounded-2xl bg-muted px-4 py-1 text-sm">
                    {[
                      ['Price', `RM ${Number(category.price ?? 0).toFixed(2)}`],
                      ['Max slots', category.max_slots ?? 'Unlimited'],
                      ['BIB start', category.bib_start ?? 1],
                    ].map(([label, value]) => (
                      <div key={label} className="flex justify-between gap-3 py-2">
                        <dt className="text-muted-foreground">{label}</dt>
                        <dd className="font-medium tabular-nums">{value}</dd>
                      </div>
                    ))}
                    <div className="flex justify-between gap-3 py-2">
                      <dt className="text-muted-foreground">Pelikat commission</dt>
                      <dd className="font-medium tabular-nums">
                        {`${ownFeePct != null ? Number(ownFeePct) : eventEffectivePct}%`}{' '}
                        <span className="text-[13px] font-normal text-muted-foreground">(read-only)</span>
                      </dd>
                    </div>
                  </dl>
                  {/* Edit + Delete — client component handles dialogs & toasts */}
                  <CategoryCardActions category={category} eventId={id} />
                </CardContent>
              </Card>
            )
          })}
        </div>
      ) : (
        <EmptyState icon={Tag} title="No categories yet" action={<AddCategoryDialog eventId={id} />}>
          Create your first race category to start accepting registrations.
        </EmptyState>
      )}
    </div>
  )
}