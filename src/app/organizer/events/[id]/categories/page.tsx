import { createClient } from '@/lib/supabase/server'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { ArrowLeft, Tag } from 'lucide-react'
import Link from 'next/link'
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
    <div className="space-y-6 px-4 sm:px-6 py-6">
      {/* Header */}
      <div className="flex items-center gap-4">
        <Link href={`/organizer/events/${id}`}>
          <Button variant="ghost" size="icon" className="shrink-0">
            <ArrowLeft className="h-4 w-4" />
          </Button>
        </Link>
        <div className="flex-1 min-w-0">
          <h1 className="text-3xl font-medium tracking-tight">Race categories</h1>
          <p className="text-muted-foreground">Manage categories for {event.name}</p>
        </div>
        <div className="shrink-0">
          <AddCategoryDialog eventId={id} />
        </div>
      </div>

      {/* Category grid */}
      {categories && categories.length > 0 ? (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {categories.map((category) => (
            <Card key={category.id} className="border-border">
              <CardHeader className="pb-2">
                <div className="flex items-start justify-between">
                  <div>
                    <CardTitle className="text-lg">{category.name}</CardTitle>
                    <CardDescription className="mt-1">
                      {category.gender || 'Open'} · {category.min_age == null && category.max_age == null ? 'All ages' : category.max_age == null ? `Ages ${category.min_age} and over` : `Ages ${category.min_age ?? 0} to ${category.max_age}`}
                    </CardDescription>
                  </div>
                  <Badge variant="outline">
                    <Tag className="mr-1 h-3 w-3" />
                    {category.bib_prefix || '—'}
                  </Badge>
                </div>
              </CardHeader>
              <CardContent>
                <div className="space-y-2 text-sm">
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Price</span>
                    <span className="font-medium">RM {Number(category.price ?? 0).toFixed(2)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Max slots</span>
                    <span className="font-medium">{category.max_slots ?? 'Unlimited'}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">BIB start</span>
                    <span className="font-medium">{category.bib_start ?? 1}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Pelikat commission</span>
                    <span className="font-medium tabular-nums">
                      {`${
                        (category as { platform_fee_pct?: number | null }).platform_fee_pct != null
                          ? Number((category as { platform_fee_pct?: number | null }).platform_fee_pct)
                          : eventEffectivePct
                      }%`}{' '}
                      <span className="text-xs font-normal text-muted-foreground">
                        (read-only)
                      </span>
                    </span>
                  </div>
                </div>
                {/* Edit + Delete — client component handles dialogs & toasts */}
                <CategoryCardActions category={category} eventId={id} />
              </CardContent>
            </Card>
          ))}
        </div>
      ) : (
        <Card className="border-border">
          <CardContent className="flex flex-col items-center justify-center py-16 text-center">
            <Tag className="h-12 w-12 text-muted-foreground mb-4" />
            <p className="text-lg font-medium mb-1">No categories yet</p>
            <p className="text-sm text-muted-foreground mb-6">
              Create your first race category to start accepting registrations.
            </p>
            <AddCategoryDialog eventId={id} />
          </CardContent>
        </Card>
      )}
    </div>
  )
}